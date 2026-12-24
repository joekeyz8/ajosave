import { contract, Keypair, Networks } from "@stellar/stellar-sdk";
import { createHash } from "crypto";
import { query } from "@/lib/db";
import { enqueueEvent } from "@/lib/outbox";
import { serverConfig } from "@/server/config";
import logger from "@/lib/logger";
import { sendEmail } from "@/server/services/email.service";

export interface Certificate {
  circleId: string;
  circleName: string;
  memberAddress: string;
  tokenId: string;
  cyclesCompleted: number;
  totalSavedUsdc: string;
  txHash: string;
  verificationUrl: string | null;
  issuedAt: Date;
}

const networkPassphrase =
  serverConfig.stellar.network === "mainnet" ? Networks.PUBLIC : Networks.TESTNET;

/** Explorer subdomain path for the configured Stellar network. */
const explorerNetwork =
  serverConfig.stellar.network === "mainnet" ? "mainnet" : "testnet";

/**
 * Deterministic certificate identifier derived from the same two values that
 * key the on-chain record: (member Stellar address, circle UUID). Stable
 * across retries, so a re-mint never produces a different token ID.
 */
export function deriveCertificateTokenId(
  memberStellarKey: string,
  circleId: string
): string {
  return createHash("sha256")
    .update(`${memberStellarKey}:${circleId}`)
    .digest("hex");
}

/**
 * Verification URL for a minted certificate. Prefers the mint transaction
 * hash; falls back to the contract page while the hash is not yet known.
 */
export function buildVerificationUrl(txHash: string | null): string | null {
  if (txHash) {
    return `https://stellar.expert/explorer/${explorerNetwork}/tx/${txHash}`;
  }
  const contractId = serverConfig.stellar.certificateContractId;
  if (contractId) {
    return `https://stellar.expert/explorer/${explorerNetwork}/contract/${contractId}`;
  }
  return null;
}

export interface MintCertificateResult {
  /** True when the on-chain mint succeeded (or the contract already had it). */
  ok: boolean;
  txHash: string | null;
  error?: string;
}

/**
 * Mint a completion certificate on-chain via the Soroban certificate contract,
 * then persist the record to PostgreSQL for fast profile queries.
 *
 * Idempotent: the contract ignores duplicate mints; the DB upsert only fills
 * in `tx_hash` when it is still NULL, so retries never duplicate a row or
 * clobber an earlier successful mint.
 *
 * Failures are reported in the result (never thrown) so callers — including
 * the outbox processor, which retries on `ok: false` — decide how to react.
 */
export async function mintCertificate(params: {
  memberStellarKey: string;
  circleId: string;
  circleName: string;
  cyclesCompleted: number;
  totalSavedUsdc: string;
}): Promise<MintCertificateResult> {
  const contractId = serverConfig.stellar.certificateContractId;
  if (!contractId) {
    logger.warn("STELLAR_CERTIFICATE_CONTRACT_ID not set — skipping certificate mint");
    return { ok: true, txHash: null };
  }

  const keypair = Keypair.fromSecret(serverConfig.stellar.serverSecretKey);
  const signer = contract.basicNodeSigner(keypair, networkPassphrase);

  const client = await contract.Client.from({
    contractId,
    networkPassphrase,
    rpcUrl: serverConfig.stellar.sorobanRpcUrl,
    publicKey: keypair.publicKey(),
    ...signer,
  });

  const circleIdBytes = toCircleIdBytes(params.circleId);

  // total_saved_usdc in stroops (multiply by 10^7)
  const totalSavedStroops = BigInt(
    Math.round(parseFloat(params.totalSavedUsdc) * 10_000_000)
  );

  const tokenId = deriveCertificateTokenId(params.memberStellarKey, params.circleId);

  let txHash = "";
  let mintOk = true;
  let mintError: string | undefined;
  try {
    // @ts-expect-error — method generated from contract ABI at runtime
    const assembled = await client.mint({
      member: params.memberStellarKey,
      circle_id: circleIdBytes,
      circle_name: params.circleName,
      cycles_completed: params.cyclesCompleted,
      total_saved_usdc: totalSavedStroops,
    });
    const sent = await assembled.send();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    txHash = (sent as any).hash ?? (sent as any).sendTransactionResponse?.hash ?? "";
    logger.info({ txHash, ...params }, "certificate minted on-chain");
  } catch (err) {
    mintOk = false;
    mintError = err instanceof Error ? err.message : String(err);
    logger.error({ err, ...params }, "certificate mint failed — persisting DB record only");
  }

  // Persist to DB regardless of on-chain result (allows retry / display without RPC).
  // DO UPDATE only fills tx_hash when it is still NULL so an outbox retry after
  // a chain failure completes the record without touching a good hash.
  await query(
    `INSERT INTO certificates
       (circle_id, circle_name, member_stellar_key, token_id,
        cycles_completed, total_saved_usdc, tx_hash, issued_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
     ON CONFLICT (circle_id, member_stellar_key)
       DO UPDATE SET tx_hash = EXCLUDED.tx_hash
       WHERE certificates.tx_hash IS NULL`,
    [
      params.circleId,
      params.circleName,
      params.memberStellarKey,
      tokenId,
      params.cyclesCompleted,
      params.totalSavedUsdc,
      txHash || null,
    ]
  );

  return mintOk ? { ok: true, txHash: txHash || null } : { ok: false, txHash: null, error: mintError };
}

/** circle_id on-chain is BytesN<32> — the UUID's 16 bytes, zero-padded to 32. */
function toCircleIdBytes(circleId: string): Buffer {
  const bytes = Buffer.alloc(32);
  Buffer.from(circleId.replace(/-/g, ""), "hex").copy(bytes);
  return bytes;
}

/**
 * Check whether the certificate contract already holds a certificate for
 * (member, circle) — e.g. minted by the Ajo contract on circle completion.
 * Returns false when no contract is configured or the RPC read fails.
 */
export async function hasOnChainCertificate(
  memberStellarKey: string,
  circleId: string
): Promise<boolean> {
  const contractId = serverConfig.stellar.certificateContractId;
  if (!contractId) return false;
  try {
    const client = await contract.Client.from({
      contractId,
      networkPassphrase,
      rpcUrl: serverConfig.stellar.sorobanRpcUrl,
    });
    // @ts-expect-error — method generated from contract ABI at runtime
    const tx = await client.has({ member: memberStellarKey, circle_id: toCircleIdBytes(circleId) });
    return tx.result === true;
  } catch (err) {
    logger.warn({ err, circleId, memberStellarKey }, "on-chain certificate check failed");
    return false;
  }
}

/**
 * Enqueue certificate mints for every member of a circle that just completed.
 *
 * Called from the completion paths (final payout, on-chain event index). Each
 * member gets an outbox event so a failed on-chain mint is logged and retried
 * by the outbox processor instead of being lost. Never throws — certificate
 * delivery must not break circle completion.
 */
export async function queueCertificatesForCircle(circleId: string): Promise<void> {
  try {
    const circleRes = await query<{ name: string; contribution_usdc: string }>(
      `SELECT name, contribution_usdc FROM circles WHERE id = $1`,
      [circleId]
    );
    if (circleRes.rowCount === 0) return;
    const circleName = circleRes.rows[0].name;
    const contributionUsdc = parseFloat(circleRes.rows[0].contribution_usdc);

    const memberRes = await query<{ stellar_public_key: string | null }>(
      `SELECT u.stellar_public_key
         FROM members m
         JOIN users u ON u.id = m.user_id
        WHERE m.circle_id = $1
        ORDER BY m.position`,
      [circleId]
    );

    // One full cycle per member — the circle completed every cycle.
    const cyclesCompleted = memberRes.rowCount ?? 0;
    if (cyclesCompleted === 0) return;
    const totalSavedUsdc = (contributionUsdc * cyclesCompleted).toFixed(7);

    // Skip members who already hold a certificate for this circle.
    const issuedRes = await query<{ member_stellar_key: string }>(
      `SELECT member_stellar_key FROM certificates WHERE circle_id = $1`,
      [circleId]
    );
    const alreadyIssued = new Set(issuedRes.rows.map((r) => r.member_stellar_key));

    let queued = 0;
    let skippedNoKey = 0;
    let verifiedOnChain = 0;
    for (const row of memberRes.rows) {
      const key = row.stellar_public_key;
      if (!key) {
        skippedNoKey += 1;
        continue;
      }
      if (alreadyIssued.has(key)) continue;

      // Verify the on-chain certificate first: when the Ajo contract already
      // minted it on completion, issue the off-chain record directly.
      if (await hasOnChainCertificate(key, circleId)) {
        await query(
          `INSERT INTO certificates
             (circle_id, circle_name, member_stellar_key, token_id,
              cycles_completed, total_saved_usdc, tx_hash, issued_at)
           VALUES ($1, $2, $3, $4, $5, $6, NULL, NOW())
           ON CONFLICT (circle_id, member_stellar_key) DO NOTHING`,
          [circleId, circleName, key, deriveCertificateTokenId(key, circleId), cyclesCompleted, totalSavedUsdc]
        );
        verifiedOnChain += 1;
        await deliverCertificateToMember({ circleId, memberStellarKey: key });
        continue;
      }

      await enqueueEvent("circle", circleId, "certificate.mint", {
        circleId,
        memberStellarKey: key,
        circleName,
        cyclesCompleted,
        totalSavedUsdc,
      });
      queued += 1;
    }

    logger.info(
      { circleId, queued, verifiedOnChain, skippedNoKey, alreadyIssued: alreadyIssued.size },
      "queued certificate mints for completed circle"
    );
  } catch (err) {
    logger.error({ err, circleId }, "failed to queue certificate mints");
  }
}

/**
 * Fetch all certificates for a user by their Stellar public key.
 */
export async function getCertificatesByUser(stellarPublicKey: string): Promise<Certificate[]> {
  const { rows } = await query<{
    circle_id: string;
    circle_name: string;
    member_stellar_key: string;
    token_id: string;
    cycles_completed: number;
    total_saved_usdc: string;
    tx_hash: string | null;
    issued_at: Date;
  }>(
    `SELECT circle_id, circle_name, member_stellar_key, token_id,
            cycles_completed, total_saved_usdc, tx_hash, issued_at
     FROM certificates
     WHERE member_stellar_key = $1
     ORDER BY issued_at DESC`,
    [stellarPublicKey]
  );

  return rows.map((r) => ({
    circleId: r.circle_id,
    circleName: r.circle_name,
    memberAddress: r.member_stellar_key,
    tokenId: r.token_id,
    cyclesCompleted: r.cycles_completed,
    totalSavedUsdc: r.total_saved_usdc,
    txHash: r.tx_hash ?? "",
    verificationUrl: buildVerificationUrl(r.tx_hash),
    issuedAt: r.issued_at,
  }));
}

/**
 * Fetch a single certificate for a member by circle and Stellar public key.
 * Returns null when no certificate has been issued yet.
 */
export async function getCertificateForMember(
  circleId: string,
  memberStellarKey: string
): Promise<Certificate | null> {
  const { rows } = await query<{
    circle_id: string;
    circle_name: string;
    member_stellar_key: string;
    token_id: string;
    cycles_completed: number;
    total_saved_usdc: string;
    tx_hash: string | null;
    issued_at: Date;
  }>(
    `SELECT circle_id, circle_name, member_stellar_key, token_id,
            cycles_completed, total_saved_usdc, tx_hash, issued_at
     FROM certificates
     WHERE circle_id = $1 AND member_stellar_key = $2`,
    [circleId, memberStellarKey]
  );
  if (rows.length === 0) return null;
  const r = rows[0];
  return {
    circleId: r.circle_id,
    circleName: r.circle_name,
    memberAddress: r.member_stellar_key,
    tokenId: r.token_id,
    cyclesCompleted: r.cycles_completed,
    totalSavedUsdc: r.total_saved_usdc,
    txHash: r.tx_hash ?? "",
    verificationUrl: buildVerificationUrl(r.tx_hash),
    issuedAt: r.issued_at,
  };
}

export interface CertificatePdfInput {
  memberName: string;
  circleName: string;
  payoutAmount: string;
  completionDate: Date;
  verificationUrl: string | null;
}

/**
 * Generate a completion certificate PDF containing the member name, circle
 * name, payout amount, completion date, and a QR code linking to the on-chain
 * verification URL. Returns the raw PDF bytes.
 */
export async function generateCertificatePdf(
  input: CertificatePdfInput
): Promise<Buffer> {
  // Loaded lazily so the PDF/QR dependencies are only pulled in when a
  // certificate is actually rendered.
  const PDFDocument = (await import("pdfkit")).default;
  const QRCode = await import("qrcode");

  const doc = new PDFDocument({ size: "A4", layout: "landscape", margin: 50 });
  const chunks: Buffer[] = [];
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const pageWidth = doc.page.width;
  const pageHeight = doc.page.height;

  doc
    .fontSize(28)
    .text("Certificate of Completion", 0, 80, { align: "center" });
  doc.moveDown(1.5);
  doc.fontSize(16).text("This certifies that", { align: "center" });
  doc.moveDown(0.5);
  doc.fontSize(24).text(input.memberName, { align: "center" });
  doc.moveDown(0.5);
  doc.fontSize(16).text("has successfully completed the circle", { align: "center" });
  doc.moveDown(0.5);
  doc.fontSize(20).text(input.circleName, { align: "center" });
  doc.moveDown(1);
  doc
    .fontSize(14)
    .text(`Payout amount: ${input.payoutAmount} USDC`, { align: "center" });
  doc.text(
    `Completion date: ${input.completionDate.toISOString().slice(0, 10)}`,
    { align: "center" }
  );

  if (input.verificationUrl) {
    const qrDataUrl = await QRCode.toDataURL(input.verificationUrl, {
      margin: 1,
      width: 160,
    });
    const qrBuffer = Buffer.from(qrDataUrl.split(",")[1], "base64");
    const qrSize = 120;
    doc.image(qrBuffer, (pageWidth - qrSize) / 2, pageHeight - qrSize - 60, {
      width: qrSize,
      height: qrSize,
    });
    doc
      .fontSize(10)
      .text("Scan to verify on-chain", 0, pageHeight - 50, { align: "center" });
  }

  doc.end();
  return done;
}

/**
 * Email a member their completion certificate PDF. Never throws — delivery
 * failures are logged so they do not break the completion flow.
 */
export async function emailCertificate(params: {
  to: string;
  memberName: string;
  circleName: string;
  pdf: Buffer;
}): Promise<boolean> {
  try {
    await sendEmail({
      to: params.to,
      subject: `Your completion certificate for ${params.circleName}`,
      html: `<p>Hi ${params.memberName},</p><p>Congratulations on completing <strong>${params.circleName}</strong>. Your completion certificate is attached.</p>`,
      attachments: [
        {
          filename: `certificate-${params.circleName.replace(/\s+/g, "-").toLowerCase()}.pdf`,
          content: params.pdf,
          contentType: "application/pdf",
        },
      ],
    });
    return true;
  } catch (err) {
    logger.error({ err, to: params.to }, "failed to email certificate");
    return false;
  }
}

/**
 * Generate and email a certificate for a single member. Looks up the member's
 * name and email from the users table. Never throws.
 */
export async function deliverCertificateToMember(params: {
  circleId: string;
  memberStellarKey: string;
}): Promise<void> {
  try {
    const cert = await getCertificateForMember(params.circleId, params.memberStellarKey);
    if (!cert) return;

    const userRes = await query<{ name: string | null; email: string | null }>(
      `SELECT name, email FROM users WHERE stellar_public_key = $1`,
      [params.memberStellarKey]
    );
    const user = userRes.rows[0];
    if (!user?.email) return;

    const pdf = await generateCertificatePdf({
      memberName: user.name ?? params.memberStellarKey,
      circleName: cert.circleName,
      payoutAmount: cert.totalSavedUsdc,
      completionDate: cert.issuedAt,
      verificationUrl: cert.verificationUrl,
    });

    await emailCertificate({
      to: user.email,
      memberName: user.name ?? "Member",
      circleName: cert.circleName,
      pdf,
    });
  } catch (err) {
    logger.error({ err, ...params }, "failed to deliver certificate to member");
  }
}
