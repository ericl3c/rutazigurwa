const { issueToken, issueDeveloperToken, verifyToken } = require('../src/services/authToken');
const { requireAdmin } = require('../src/middleware/auth');

describe('bearer authentication tokens', () => {
  const originalSecret = process.env.AUTH_TOKEN_SECRET;

  beforeAll(() => {
    process.env.AUTH_TOKEN_SECRET = 'test-auth-token-secret';
  });

  afterAll(() => {
    if (originalSecret === undefined) delete process.env.AUTH_TOKEN_SECRET;
    else process.env.AUTH_TOKEN_SECRET = originalSecret;
  });

  test('validates tokens for their matching role and user', () => {
    const token = issueToken('admin', 42);

    expect(verifyToken(token, 'admin')).toEqual({ id: 42 });
    expect(verifyToken(token, 'member')).toBeNull();
  });

  test('rejects tampered and malformed tokens', () => {
    const token = issueToken('member', 7);

    expect(verifyToken(`${token}x`, 'member')).toBeNull();
    expect(verifyToken('not-a-token', 'member')).toBeNull();
  });

  test('developer tokens retain the developer identity and selected role', () => {
    const token = issueDeveloperToken(12, 'dev@example.com', 'expense_approver');
    expect(verifyToken(token, 'developer')).toEqual({
      id: 12, email: 'dev@example.com', selectedRole: 'expense_approver',
    });
    expect(verifyToken(token, 'admin')).toBeNull();
    expect(() => issueDeveloperToken(12, 'dev@example.com', 'root')).toThrow();
  });

  test('Admin middleware accepts only a Developer session selecting Admin', (done) => {
    const makeRequest = (token) => ({
      get: (name) => name === 'Authorization' ? `Bearer ${token}` : undefined,
    });
    requireAdmin(makeRequest(issueDeveloperToken(12, 'dev@example.com', 'admin')), {}, (error) => {
      expect(error).toBeUndefined();
      requireAdmin(makeRequest(issueDeveloperToken(12, 'dev@example.com', 'auditor')), {}, (denied) => {
        expect(denied).toMatchObject({ status: 403, code: 'FORBIDDEN' });
        done();
      });
    });
  });
});
