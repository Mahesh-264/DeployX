# API examples

Register:

```bash
curl -X POST http://localhost:4100/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"name":"Example Developer","email":"dev@example.com","password":"a-long-password-123"}'
```

Login:

```bash
curl -X POST http://localhost:4100/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"dev@example.com","password":"a-long-password-123"}'
```

Use the returned token:

```bash
curl http://localhost:4100/api/projects \
  -H "Authorization: Bearer YOUR_TOKEN"
```

Create a project:

```bash
curl -X POST http://localhost:4100/api/projects \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"payments-api","repositoryUrl":"https://github.com/acme/payments-api","defaultBranch":"main"}'
```
