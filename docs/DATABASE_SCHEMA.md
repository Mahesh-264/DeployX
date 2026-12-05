# Database schema

Prisma currently defines `User`, `Project`, `Environment`, and `Deployment`, backed by PostgreSQL. The initial migration is `backend/prisma/migrations/20261205075725_init`. Ownership is represented by `Project.ownerId`; environment and deployment rows reference their project. Project creation creates the default environments in the same nested Prisma write.

Indexes and uniqueness constraints cover user email, project owner/update time, environment name per project, and deployment version per project. Deleting a project cascades its environments and deployments. No migration was necessary for the changes in this implementation pass; existing data was not reset.

Workspace membership, role grants, encrypted variables, builds/stages, releases, targets, activity/audit events, webhook records, worker heartbeats, alerts, and monitoring metrics are not in the schema yet.
