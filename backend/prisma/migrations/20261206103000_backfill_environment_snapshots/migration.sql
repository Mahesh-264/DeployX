INSERT INTO "EnvironmentConfigVersion" ("id", "version", "snapshot", "createdAt", "environmentId")
SELECT
  'envv_' || md5(e."id" || ':' || e."configVersion"),
  e."configVersion",
  jsonb_build_object(
    'id', e."id",
    'name', e."name",
    'type', e."type"::text,
    'branchPattern', e."branchPattern",
    'variables', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('key', v."key", 'encryptedValue', v."encryptedValue", 'isSecret', v."isSecret"))
      FROM "EnvironmentVariable" v WHERE v."environmentId" = e."id"
    ), '[]'::jsonb)
  ),
  CURRENT_TIMESTAMP,
  e."id"
FROM "Environment" e
ON CONFLICT ("environmentId", "version") DO NOTHING;
