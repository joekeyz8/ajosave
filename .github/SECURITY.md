# Security Policy

## Reporting a Vulnerability

We take the security of AjoSave seriously. If you believe you have found a security vulnerability, please report it to us privately so we can address it before it is publicly disclosed.

**Please do not open a public GitHub issue for security vulnerabilities.**

### How to Report

- **Email:** [security@ajosave.app](mailto:security@ajosave.app)
- **GitHub:** Use the repository's [private vulnerability reporting](https://github.com/ajosave/ajosave/security/advisories/new) form (Security tab → Report a vulnerability)

Please include as much of the following information as possible to help us triage and reproduce the issue quickly:

- A description of the vulnerability and its potential impact
- Steps to reproduce the issue (proof-of-concept, screenshots, or logs where possible)
- The affected component, version, or commit hash
- Any suggested remediation or mitigation
- Your contact details so we can follow up with questions

### What to Expect

| Stage | Target timeframe |
| --- | --- |
| Acknowledgement of your report | Within 2 business days |
| Initial triage and severity assessment | Within 5 business days |
| Status update and remediation plan | Within 10 business days |
| Fix or mitigation for confirmed vulnerabilities | Depends on severity; critical issues are prioritised |

We will keep you informed throughout the process and will credit you in the release notes once a fix is published, unless you prefer to remain anonymous.

## Responsible Disclosure Policy

We ask that security researchers follow responsible disclosure practices:

- Give us a reasonable opportunity to investigate and fix the issue before any public disclosure. We aim to resolve critical issues within 30 days and will agree a coordinated disclosure timeline with you.
- Do not access, modify, or delete data belonging to other users.
- Do not perform denial-of-service attacks, spam, or social engineering against our users or staff.
- Do not exploit a vulnerability beyond the minimum necessary to demonstrate it.
- Only test against accounts and data you own or have explicit permission to test.
- Do not publicly disclose the vulnerability, proof-of-concept, or details until a fix has been released or a coordinated disclosure date has been agreed.

We will not pursue legal action against researchers who act in good faith and in accordance with this policy.

## Scope

### In Scope

- The AjoSave web application and APIs
- Authentication and authorisation logic
- Payment and transaction handling
- Data storage, encryption, and access controls
- Infrastructure configuration exposed through the application

### Out of Scope

- Vulnerabilities in third-party services or dependencies that are already publicly known and patched upstream
- Issues requiring physical access to a user's device
- Social engineering attacks against users or staff
- Denial-of-service or resource-exhaustion attacks
- Reports generated solely by automated scanners without a demonstrated impact
- Missing security headers or best-practice hardening without a demonstrable exploit
- Self-XSS or issues that require the victim to paste code into the console

## Bug Bounty

AjoSave does not currently operate a paid bug bounty programme. We do, however, gratefully acknowledge valid reports and will credit researchers in our release notes (with your permission). If a bounty programme is introduced in future, it will be documented here.

## Safe Harbour

We consider security research conducted in accordance with this policy to be authorised conduct. We will not initiate legal action or request law enforcement investigation against researchers who comply with this policy, and we will work with you to understand and resolve the issue.

## Contact

For any questions about this policy, contact us at [security@ajosave.app](mailto:security@ajosave.app).