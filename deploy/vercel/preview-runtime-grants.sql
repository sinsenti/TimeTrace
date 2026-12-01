-- Run as the migration role on the dedicated synthetic database, after migration.
-- Create timetrace_runtime with SQL (not a Neon Console admin role) and set its password separately.
\set ON_ERROR_STOP on
BEGIN;
DO $$
BEGIN
    IF current_database() <> 'timetrace_preview' OR current_user = 'timetrace_runtime' THEN
        RAISE EXCEPTION 'This script is for the dedicated preview database and its migration role only';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_roles WHERE rolname = 'timetrace_runtime' AND rolcanlogin AND NOT rolsuper
            AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication AND NOT rolbypassrls
    ) OR EXISTS (
        SELECT 1 FROM pg_auth_members WHERE member = 'timetrace_runtime'::regrole
    ) THEN
        RAISE EXCEPTION 'Create a plain SQL runtime login without role memberships first';
    END IF;
END $$;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT CONNECT ON DATABASE timetrace_preview TO timetrace_runtime;
GRANT USAGE ON SCHEMA public TO timetrace_runtime;
GRANT SELECT ON public.task, public.taskstatus, public.scheduled_session, public.session,
    public.mutation_operation, public.work_correction, public.timer_notification,
    public.hosted_timer_state, public.timetrace_hosted_version TO timetrace_runtime;
GRANT INSERT ON public.session TO timetrace_runtime;
GRANT INSERT, UPDATE ON public.mutation_operation TO timetrace_runtime;
GRANT UPDATE ON public.hosted_timer_state TO timetrace_runtime;
COMMIT;
