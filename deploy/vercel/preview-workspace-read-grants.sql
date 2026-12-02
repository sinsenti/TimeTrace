-- Run as the migration role only after the workspace-read migration on the synthetic preview DB.
\set ON_ERROR_STOP on
BEGIN;
DO $$
BEGIN
    IF current_database() <> 'timetrace_preview' OR current_user = 'timetrace_runtime' THEN
        RAISE EXCEPTION 'This script is for the dedicated preview database and its migration role only';
    END IF;
    IF (SELECT version_num FROM public.timetrace_hosted_version) IS DISTINCT FROM '0002_hosted_workspace_reads' THEN
        RAISE EXCEPTION 'Apply the hosted workspace read revision first';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_roles WHERE rolname = 'timetrace_runtime' AND rolcanlogin AND NOT rolsuper
            AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication AND NOT rolbypassrls
            AND NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member = pg_roles.oid)
    ) THEN
        RAISE EXCEPTION 'A restricted runtime login is required';
    END IF;
END $$;
GRANT SELECT ON public.recurrenceexception, public.taskreview, public.ratingdefinition,
    public.ratingentry TO timetrace_runtime;
COMMIT;
