ALTER TABLE "AuditLog" DROP CONSTRAINT "AuditLog_projectId_fkey";
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;
