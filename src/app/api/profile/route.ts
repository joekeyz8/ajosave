import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

const STELLAR_ADDRESS_REGEX = /^G[A-Z2-7]{55}$/;

export const stellarAddressSchema = z
  .string()
  .refine((value) => STELLAR_ADDRESS_REGEX.test(value), {
    message: "Invalid Stellar address: must be a 56-character G... public key using valid base32 characters",
  });

const profileUpdateSchema = z.object({
  stellarAddress: stellarAddressSchema.optional(),
  displayName: z.string().min(1).max(100).optional(),
  email: z.string().email().optional(),
  bio: z.string().max(500).optional(),
});

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const newUrl = url.pathname.replace('/api/profile', '/api/v1/profile');
  
  return NextResponse.redirect(new URL(newUrl + url.search, url.origin), {
    status: 301,
    headers: {
      'X-API-Deprecated': 'true',
      'X-API-Deprecation-Info': 'This endpoint is deprecated. Use /api/v1/profile instead.',
    }
  });
}

export async function PUT(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON body" },
      { status: 400 }
    );
  }

  const parsed = profileUpdateSchema.safeParse(body);
  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path.join(".") || "body";
      if (!fieldErrors[field]) {
        fieldErrors[field] = [];
      }
      fieldErrors[field].push(issue.message);
    }

    return NextResponse.json(
      {
        error: "Validation failed",
        fieldErrors,
      },
      { status: 422 }
    );
  }

  const url = new URL(req.url);
  const newUrl = url.pathname.replace('/api/profile', '/api/v1/profile');
  
  return NextResponse.redirect(new URL(newUrl, url.origin), {
    status: 308, // Preserve PUT method
    headers: {
      'X-API-Deprecated': 'true',
      'X-API-Deprecation-Info': 'This endpoint is deprecated. Use /api/v1/profile instead.',
    }
  });
}