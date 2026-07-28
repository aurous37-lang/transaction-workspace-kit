# Security Policy

Please report vulnerabilities privately through the repository's GitHub
security-advisory interface. Do not open a public issue containing credentials,
private keys, UCAN tokens, webhook secrets, transaction data, or personal data.

The latest revision of the default branch is supported.

## Operational requirements

- Use least-privilege GitHub tokens.
- Keep GitLawb identity directories private and outside shared workspaces.
- Use high-entropy webhook secrets and verify the raw request body.
- Persist provider delivery IDs to reject webhook replays.
- Do not treat workspace provisioning as proof of delivery or settlement.
