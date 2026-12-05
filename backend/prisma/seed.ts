import dotenv from "dotenv";
dotenv.config({ path: process.env.ENV_FILE || ".env" });
import { PrismaClient, EnvironmentType } from "@deployx/prisma-phase5";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

async function main() {
  const email = "demo@deployx.local";
  const passwordHash = await bcrypt.hash("DeployX-Demo-2026!", 12);
  const user = await prisma.user.upsert({
    where: { email },
    update: {},
    create: { name: "Demo Developer", email, passwordHash }
  });
  const workspace = await prisma.workspace.findFirst({ where: { ownerId: user.id }, orderBy: { createdAt: "asc" } }) ?? await prisma.workspace.create({ data: { name: `${user.name}'s workspace`, ownerId: user.id, members: { create: { userId: user.id, role: "OWNER" } } } });

  const project = await prisma.project.upsert({
    where: { id: "demo-project-deployx" },
    update: {},
    create: {
      id: "demo-project-deployx",
      name: "Storefront API",
      description: "Sample service to explore DeployX project and release management.",
      repositoryUrl: "https://github.com/example/storefront-api",
      defaultBranch: "main",
      ownerId: user.id,
      workspaceId: workspace.id,
      environments: {
        create: [
          { name: "development", type: EnvironmentType.DEVELOPMENT },
          { name: "staging", type: EnvironmentType.STAGING },
          { name: "production", type: EnvironmentType.PRODUCTION }
        ]
      }
    }
  });

  console.log(`Seeded ${email} / DeployX-Demo-2026! (project: ${project.name})`);
}

main().finally(() => prisma.$disconnect());
