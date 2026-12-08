-- Run only against the dedicated Production database after the pinned forward migration.
-- Create the three plain SQL logins separately; never put passwords in this file.
\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
    role_name text;
    role_id oid;
BEGIN
    IF current_database() <> 'timetrace_production' OR session_user <> 'timetrace_production_owner'
       OR current_user <> session_user OR current_schema() <> 'public' THEN
        RAISE EXCEPTION 'This script requires the dedicated Production owner and public schema';
    END IF;
    IF (SELECT array_agg(version_num) FROM public.timetrace_hosted_version)
        IS DISTINCT FROM ARRAY['0008_dashboard_starters']::varchar[] THEN
        RAISE EXCEPTION 'Apply the reviewed hosted schema before granting access';
    END IF;
    FOREACH role_name IN ARRAY ARRAY[
        'timetrace_production_runtime', 'timetrace_production_installer', 'timetrace_production_backup'
    ] LOOP
        SELECT oid INTO role_id FROM pg_roles WHERE rolname = role_name AND rolcanlogin AND NOT rolsuper
            AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication AND NOT rolbypassrls;
        IF role_id IS NULL OR EXISTS (SELECT 1 FROM pg_auth_members WHERE member = role_id)
           OR EXISTS (SELECT 1 FROM pg_database WHERE datdba = role_id)
           OR EXISTS (SELECT 1 FROM pg_class WHERE relowner = role_id)
           OR EXISTS (SELECT 1 FROM pg_namespace WHERE nspowner = role_id) THEN
            RAISE EXCEPTION 'Create plain logins with no role memberships or ownership first';
        END IF;
    END LOOP;
END $$;
REVOKE CONNECT, TEMP ON DATABASE timetrace_production FROM PUBLIC;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT CONNECT ON DATABASE timetrace_production TO
    timetrace_production_runtime, timetrace_production_installer, timetrace_production_backup;
GRANT USAGE ON SCHEMA public TO
    timetrace_production_runtime, timetrace_production_installer, timetrace_production_backup;
GRANT SELECT ON public.task, public.taskstatus, public.scheduled_session, public.session,
    public.recurrenceexception, public.local_all_day_event, public.mutation_operation, public.work_correction,
    public.timer_notification, public.hosted_timer_state, public.timetrace_hosted_version,
    public.taskreview, public.dayreview, public.ratingdefinition, public.ratingentry,
    public.habit, public.habitlog, public.habitgoalhistory, public.workspace_preferences,
    public.goal_definition, public.goal_settings_version, public.goal_settings_receipt, public.goal_reporting_context,
    public.dashboard, public.dashboardwidget, public.dashboard_starter_state
    TO timetrace_production_runtime, timetrace_production_installer, timetrace_production_backup;
GRANT INSERT, UPDATE, DELETE ON public.task, public.taskstatus, public.scheduled_session, public.session,
    public.recurrenceexception, public.local_all_day_event, public.ratingdefinition, public.ratingentry,
    public.habit, public.habitlog, public.habitgoalhistory, public.dashboard, public.dashboardwidget
    TO timetrace_production_runtime;
GRANT INSERT, UPDATE ON public.mutation_operation, public.timer_notification, public.taskreview, public.dayreview,
    public.goal_definition, public.dashboard_starter_state TO timetrace_production_runtime;
GRANT INSERT ON public.work_correction, public.goal_settings_version, public.goal_settings_receipt,
    public.goal_reporting_context TO timetrace_production_runtime;
GRANT UPDATE ON public.hosted_timer_state, public.workspace_preferences TO timetrace_production_runtime;
-- Installer only: UPDATE permits the exclusive empty-target lock; DELETE only clears bootstrap rows.
GRANT INSERT, UPDATE ON public.task, public.taskstatus, public.scheduled_session, public.session,
    public.recurrenceexception, public.local_all_day_event, public.mutation_operation, public.work_correction,
    public.timer_notification, public.hosted_timer_state, public.taskreview, public.dayreview,
    public.ratingdefinition, public.ratingentry, public.habit, public.habitlog, public.habitgoalhistory,
    public.workspace_preferences, public.goal_definition, public.goal_settings_version, public.goal_settings_receipt,
    public.goal_reporting_context, public.dashboard, public.dashboardwidget, public.dashboard_starter_state
    TO timetrace_production_installer;
GRANT DELETE ON public.taskstatus, public.workspace_preferences, public.hosted_timer_state
    TO timetrace_production_installer;
COMMIT;
