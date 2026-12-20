UPDATE "admin_role"
SET "permissions" = array_append("permissions", 'projects.view'), "updatedAt" = CURRENT_TIMESTAMP
WHERE NOT "builtIn" AND NOT ('projects.view' = ANY("permissions"));
