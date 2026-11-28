# Backend Ledger

Backend Ledger is a Node.js and MongoDB ledger-style REST API for managing users, accounts, and monetary transfers. It is built with Express and Mongoose and includes JWT/cookie authentication, password hashing, MongoDB transactions, idempotency fields, immutable ledger entries, and Gmail OAuth2 email notifications.

The repository represents an in-progress implementation. Several modules contain wiring or naming inconsistencies that prevent some routes from running unchanged. Those items are documented in [Known implementation issues](#known-implementation-issues).

## Contents

- [Features](#features)
- [Technology stack](#technology-stack)
- [Architecture](#architecture)
- [Project structure](#project-structure)
- [Data models](#data-models)
- [API reference](#api-reference)
- [Authentication](#authentication)
- [Environment configuration](#environment-configuration)
- [Installation and running](#installation-and-running)
- [Transaction flow](#transaction-flow)
- [Email notifications](#email-notifications)
- [Security notes](#security-notes)
- [Known implementation issues](#known-implementation-issues)
- [Testing and development](#testing-and-development)

## Features

- User registration and login
- bcrypt password hashing
- JWT generation and verification
- Authentication through a `token` cookie or a Bearer-style authorization header
- Creation of user accounts
- Creation of ledger-backed transactions
- MongoDB session/transaction support for debit and credit entries
- Idempotency key storage on transactions
- Account status validation
- Immutable ledger schema constraints
- Registration, successful-transfer, and failed-transfer email templates
- Support for an initial-funds/system-user transfer concept

## Technology stack

| Area | Technology |
|---|---|
| Runtime | Node.js |
| API framework | Express 5 |
| Database | MongoDB |
| MongoDB ODM | Mongoose 9 |
| Authentication | JSON Web Tokens (`jsonwebtoken`) |
| Password hashing | bcryptjs |
| Cookies | cookie-parser |
| Configuration | dotenv |
| Email | Nodemailer with Gmail OAuth2 |
| Development server | Nodemon |

## Architecture

The application follows a route/controller/model layout:

```text
HTTP request
    |
    v
Express app (src/app.js)
    |
    v
Route module
    |
    v
Authentication middleware
    |
    v
Controller
    |
    +--> Mongoose models
    |
    +--> Email service
    |
    v
HTTP response
```

The application entry point loads environment variables, connects to MongoDB, mounts the Express application, and listens on port `3000`.

The API currently mounts these route prefixes:

| Prefix | Module |
|---|---|
| `/api/auth` | Authentication |
| `/api/account` | Account management |
| `/api/transactions` | Money transfers |

## Project structure

```text
backend-ledger/
├── .env                       # Local environment variables
├── package.json               # Dependencies and npm scripts
├── package-lock.json          # Exact dependency versions
├── server.js                  # Application entry point
└── src/
    ├── app.js                 # Express setup and route mounting
    ├── config/
    │   └── db.js              # Mongoose database connection
    ├── controllers/
    │   ├── auth.controller.js
    │   ├── account.controller.js
    │   └── transaction.controller.js
    ├── middleware/
    │   └── auth.middleware.js # JWT authentication middleware
    ├── models/
    │   ├── user.model.js
    │   ├── account.model.js
    │   ├── transaction.model.js
    │   └── ledger.model.js
    ├── routes/
    │   ├── auth.routes.js
    │   ├── account.routes.js
    │   └── transaction.routes.js
    └── services/
        └── email.service.js   # Nodemailer email templates
```

The `.agents`, `.fallow`, and `node_modules` directories are tooling/dependency directories and are not part of the application source.

## Data models

### User

The user model stores:

- `email`: required, normalized lowercase, trimmed, unique, and regex-validated
- `name`: required
- `password`: required, with a minimum length of six characters; selected by default in queries
- `systemUser`: a boolean, immutable flag excluded from normal query results
- `createdAt` and `updatedAt` timestamps

The `pre("save")` hook hashes a modified password with bcrypt using 10 salt rounds. A `comparePassword()` method compares a plaintext password with the stored hash.

### Account

An account stores:

- `user`: a reference to the user who owns it
- `status`: `ACTIVE`, `INACTIVE`, or `CLOSED`; defaults to `ACTIVE`
- `currency`: defaults to `USD`
- `createdAt` and `updatedAt` timestamps

An index exists on the owner and account status.

### Transaction

A transaction stores:

- `fromAccount`: source account
- `toAccount`: destination account
- `status`: `PENDING`, `COMPLETED`, or `FAILED`
- `amount`: a non-negative number
- `idempotencyKey`: a required unique key
- `createdAt` and `updatedAt` timestamps

The intended transaction lifecycle is `PENDING` to `COMPLETED`, with `FAILED` reserved for unsuccessful transfers.

### Ledger

A ledger entry is an append-only accounting record containing:

- `account`: the affected account
- `amount`: the transfer amount
- `transaction`: the parent transaction
- `type`: `CREDIT` or `DEBIT`

The account, amount, transaction, and type fields are immutable. Mongoose middleware rejects update and delete operations, while direct bypass operations or database-level access could still modify a MongoDB document outside application validation.

Double-entry semantics are represented by creating one debit entry for the sender and one credit entry for the recipient for each completed transfer.

## API reference

The intended API behavior is described below.

### Register

```http
POST /api/auth/register
Content-Type: application/json

{
  "email": "person@example.com",
  "password": "strong-password",
  "name": "Person Name"
}
```

Returns `201 Created` with the public user fields and a JWT.

### Login

```http
POST /api/auth/login
Content-Type: application/json

{
  "email": "person@example.com",
  "password": "strong-password"
}
```

Returns `200 OK` with the public user fields and a JWT valid for three days.

### Create account

```http
POST /api/account
Cookie: token=<jwt>
```

You may alternatively send `Authorization: Bearer <jwt>`. The account is associated with the authenticated user and starts as `ACTIVE`.

### Create transfer

```http
POST /api/transactions
Cookie: token=<jwt>
Content-Type: application/json

{
  "fromAccount": "<source-account-id>",
  "toAccount": "<destination-account-id>",
  "amount": 100,
  "idempotencyKey": "unique-request-id"
}
```

The route is intended to:

- validate the request and accounts
- ensure both accounts are active
- derive and verify the source balance
- create a pending transaction
- write debit and credit ledger entries
- mark the transaction completed
- return the completed transaction

### Create initial funds

```http
POST /api/transactions/system/initial-funds
Cookie: token=<jwt>
Content-Type: application/json

{
  "toAccount": "<destination-account-id>",
  "amount": 100,
  "idempotencyKey": "unique-request-id"
}
```

This endpoint is intended for authenticated system users to credit an account from a system account. It should not be exposed publicly in production.

## Authentication

Tokens are signed with `JWT_SECRET`. Registration tokens expire after one hour and login tokens expire after three days.

The normal authentication middleware:

1. reads `req.cookies.token`;
2. falls back to the `Authorization` header;
3. verifies the JWT;
4. loads the user from `decoded.userId`;
5. adds the user to `req.user`.

The system-user middleware is intended to perform the same JWT check and additionally require `systemUser: true`.

## Environment configuration

Create or replace `.env` in the project root.

| Variable | Required | Purpose |
|---|---:|---|
| `MONGO_URI` | Yes | MongoDB connection string |
| `JWT_SECRET` | Yes | Signing secret for JWTs |
| `EMAIL_USER` | Email only | Gmail account used as the sender |
| `CLIENT_ID` | Email only | Google OAuth2 client ID |
| `CLIENT_SECRET` | Email only | Google OAuth2 client secret |
| `REFRESH_TOKEN` | Email only | Google OAuth2 refresh token |

Example structure:

```dotenv
MONGO_URI=mongodb://127.0.0.1:27017/backend-ledger
JWT_SECRET=replace-with-a-long-random-secret

EMAIL_USER=ledger@example.com
CLIENT_ID=google-oauth-client-id
CLIENT_SECRET=google-oauth-client-secret
REFRESH_TOKEN=google-oauth-refresh-token
```

Never commit real database credentials or OAuth secrets. The repository currently contains a `.env` file, so rotate every credential stored there and ensure `.env` is excluded by `.gitignore` before publishing the repository.

## Installation and running

Requirements:

- Node.js 18 or newer
- npm
- A reachable MongoDB instance

Install dependencies:

```powershell
npm install
```

Start MongoDB and provide the environment variables described above.

Development mode:

```powershell
npm run dev
```

Production-style mode:

```powershell
npm start
```

The server listens on `http://localhost:3000`.

## Transaction flow

The implemented transfer controller is intended to follow this sequence:

1. Validate required account and amount fields.
2. Verify that the source and destination accounts exist.
3. Look for an existing transaction with the idempotency key.
4. Return the existing completed or pending state when appropriate.
5. Require both accounts to be `ACTIVE`.
6. Derive the sender balance from ledger entries.
7. Start a MongoDB session and transaction.
8. Create a `PENDING` transaction.
9. Create a debit ledger entry for the source account.
10. Create a credit ledger entry for the destination account.
11. Mark the transaction `COMPLETED`.
12. Commit the MongoDB session.
13. Send a transaction notification email.

The use of an idempotency key and MongoDB session is intended to reduce duplicate transfers and keep ledger entries and transaction state consistent within the database.

## Email notifications

The email service uses Nodemailer and Gmail OAuth2. It defines:

- registration welcome email
- successful transaction email
- failed transaction email

The service opens a Gmail transporter at module load and verifies the configuration. Email delivery failures are logged and swallowed by `sendEmail()`, so an email failure does not necessarily become an API error.

## Security notes

- Use a cryptographically strong, environment-specific `JWT_SECRET`.
- Store MongoDB and OAuth credentials only in an untracked environment file or secret manager.
- Configure cookies with `httpOnly`, `secure`, `sameSite`, and an appropriate `maxAge` before production use.
- Restrict the system-initial-funds endpoint to trusted system users or administrative infrastructure.
- Add authorization checks so an account owner cannot create transfers from another user's account.
- Add positive and finite amount validation in addition to the Mongoose minimum.
- Add centralized error handling and do not expose database or implementation errors to clients.
- Add rate limiting and brute-force protection to authentication endpoints.
- Bind the service to an appropriate host and use HTTPS in deployment.

## Known implementation issues

The repository is not currently a fully runnable reference implementation. The following inconsistencies should be resolved before use:

1. `src/routes/auth.routes.js` imports `userRegisterController` but then references an undefined `authController` variable.
2. `src/routes/transaction.routes.js` does not import `authMiddleware` or `transactionController`.
3. Controller exports in `transaction.controller.js` use `createTransaction` and `createInitialFundsTransaction`, while the route code names `createTransactionController` and `createInitialFundsController`.
4. `email.service.js` exports `sendTransactionEmail`, but `transaction.controller.js` calls `sendTransactionEmailNotification`.
5. The transaction schema field is `idempotencyKey`, but several controller references use `idempotencykey`.
6. The normal authorization-header parser has a character-split bug.
7. The system-user middleware references `decoded.user.Id` instead of `decoded.userId`.
8. `account.model.js` has no `getBalance()` method, but `createTransaction()` calls `fromUserAccount.getBalance()`.
9. The insufficient-balance response is a template-style string inside an ordinary single-quoted string.
10. The catch block does not abort or end the MongoDB session when a transfer fails.
11. The transfer controller waits for 15 seconds between debit and credit ledger entries.
12. The initial-funds path creates a Mongoose document but does not create it through `transactionModel.create(..., { session })`.
13. Mongoose model references do not consistently match model names:
    - `User` vs `user`
    - `account` vs `Account`
    - `Transaction` vs `transaction`
14. The test script is a placeholder and does not run tests.

These points describe current source behavior, not a completed production design.

## Testing and development

No automated test suite is currently configured. The `npm test` script prints an error and exits:

```json
"test": "echo \"Error: no test specified\" && exit 1"
```

Recommended test coverage before release:

- user registration, duplicate email handling, login, and password hashing
- JWT middleware and system-user authorization
- account creation and status validation
- balance calculation from ledger entries
- successful debit/credit transfer
- insufficient balance
- idempotency replay
- failed transaction/session rollback
- immutable ledger update and delete attempts
- email service success and failure behavior
