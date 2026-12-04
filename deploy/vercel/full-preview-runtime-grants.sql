-- Run on the dedicated full synthetic database as the migration role, after migration.
-- Create a new plain SQL login timetrace_full_runtime with a password set separately.
\set ON_ERROR_STOP on
BEGIN;
DO $$
BEGIN
    IF current_database() <> 'timetrace_full_preview' OR current_user = 'timetrace_full_runtime' THEN
        RAISE EXCEPTION 'This script is for the full synthetic preview database and its migration role only';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_roles WHERE rolname = 'timetrace_full_runtime' AND rolcanlogin AND NOT rolsuper
            AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication AND NOT rolbypassrls
    ) OR EXISTS (
        SELECT 1 FROM pg_auth_members WHERE member = 'timetrace_full_runtime'::regrole
    ) OR EXISTS (
        SELECT 1 FROM pg_database WHERE datname = current_database() AND datdba = 'timetrace_full_runtime'::regrole
    ) OR EXISTS (
        SELECT 1 FROM pg_class WHERE relowner = 'timetrace_full_runtime'::regrole
    ) OR EXISTS (
        SELECT 1 FROM pg_namespace WHERE nspowner = 'timetrace_full_runtime'::regrole
    ) THEN
        RAISE EXCEPTION 'Create a plain SQL runtime login without role memberships or ownership first';
    END IF;
    IF (SELECT array_agg(version_num) FROM public.timetrace_hosted_version)
        IS DISTINCT FROM ARRAY['0008_dashboard_starters']::varchar[] THEN
        RAISE EXCEPTION 'Apply the reviewed hosted schema before granting runtime access';
    END IF;
END $$;
REVOKE CONNECT, TEMP ON DATABASE timetrace_full_preview FROM PUBLIC;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT CONNECT ON DATABASE timetrace_full_preview TO timetrace_full_runtime;
GRANT USAGE ON SCHEMA public TO timetrace_full_runtime;
GRANT SELECT ON public.task, public.taskstatus, public.scheduled_session, public.session,
    public.recurrenceexception, public.local_all_day_event, public.mutation_operation, public.work_correction,
    public.timer_notification, public.hosted_timer_state, public.timetrace_hosted_version,
    public.taskreview, public.dayreview, public.ratingdefinition, public.ratingentry,
    public.habit, public.habitlog, public.habitgoalhistory, public.workspace_preferences,
    public.goal_definition, public.goal_settings_version, public.goal_settings_receipt, public.goal_reporting_context,
    public.dashboard, public.dashboardwidget, public.dashboard_starter_state TO timetrace_full_runtime;
-- Session deletion is needed for the reviewed removal of legacy *planned* entries; the hosted
-- route set does not include unrestricted recorded-work deletion.
GRANT INSERT, UPDATE, DELETE ON public.task, public.taskstatus, public.scheduled_session, public.session,
    public.recurrenceexception, public.local_all_day_event, public.ratingdefinition, public.ratingentry,
    public.habit, public.habitlog, public.habitgoalhistory, public.dashboard, public.dashboardwidget
    TO timetrace_full_runtime;
GRANT INSERT, UPDATE ON public.mutation_operation, public.timer_notification, public.taskreview, public.dayreview,
    public.goal_definition, public.dashboard_starter_state TO timetrace_full_runtime;
GRANT INSERT ON public.work_correction, public.goal_settings_version, public.goal_settings_receipt,
    public.goal_reporting_context TO timetrace_full_runtime;
GRANT UPDATE ON public.hosted_timer_state, public.workspace_preferences TO timetrace_full_runtime;
COMMIT;
