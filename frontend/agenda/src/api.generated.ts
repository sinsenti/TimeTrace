// Generated from the FastAPI contracts. Run npm run generate; do not edit.

export interface paths {
    "/agenda": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List Agenda */
        get: operations["list_agenda_agenda_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/agenda/legacy/{session_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Legacy Agenda Entry */
        get: operations["get_legacy_agenda_entry_agenda_legacy__session_id__get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/agenda/occurrences/{occurrence_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Agenda Occurrence */
        get: operations["get_agenda_occurrence_agenda_occurrences__occurrence_id__get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/all-day-events": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List Events */
        get: operations["list_events_all_day_events_get"];
        put?: never;
        /** Create Event */
        post: operations["create_event_all_day_events_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/all-day-events/{occurrence_id}/change": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Change Event */
        post: operations["change_event_all_day_events__occurrence_id__change_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/analytics/capabilities": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Analytics Capabilities */
        get: operations["get_analytics_capabilities_analytics_capabilities_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/analytics/inspection": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Read Statistics Inspection */
        post: operations["read_statistics_inspection_analytics_inspection_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/analytics/query": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Run Analytics Query */
        post: operations["run_analytics_query_analytics_query_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/analytics/query/export": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Export Structured Query */
        post: operations["export_structured_query_analytics_query_export_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/analytics/sql": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Run Analytics Sql
         * @description Run a read-only SQL widget query. Sandbox: see `core/sql_guard.py`.
         *
         *     Disabled unless `TIMETRACE_SQL_WIDGETS_ENABLED` is set; the service raises
         *     `ValidationError` (HTTP 400) when it is off.
         */
        post: operations["run_analytics_sql_analytics_sql_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/analytics/sql/schema": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Analytics Sql Schema */
        get: operations["get_analytics_sql_schema_analytics_sql_schema_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/agenda/export": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Export Agenda Briefing
         * @description Exports structured, scannable Markdown briefing logs without decorative icons.
         */
        get: operations["export_agenda_briefing_api_agenda_export_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/ai/conversations": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List Conversations */
        get: operations["list_conversations_api_ai_conversations_get"];
        put?: never;
        /** Create Conversation */
        post: operations["create_conversation_api_ai_conversations_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/ai/conversations/{conversation_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Conversation */
        get: operations["get_conversation_api_ai_conversations__conversation_id__get"];
        put?: never;
        post?: never;
        /** Delete Conversation */
        delete: operations["delete_conversation_api_ai_conversations__conversation_id__delete"];
        options?: never;
        head?: never;
        /** Update Conversation */
        patch: operations["update_conversation_api_ai_conversations__conversation_id__patch"];
        trace?: never;
    };
    "/api/ai/conversations/{conversation_id}/messages": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Post Message
         * @description Non-streaming: returns `AIChatTurnResponse`. `stream: true`: returns
         *     `text/event-stream` (spec S7) -- the response shape necessarily differs, so no single
         *     `response_model` covers both.
         */
        post: operations["post_message_api_ai_conversations__conversation_id__messages_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/ai/drafts/batches": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List Draft Batches */
        get: operations["list_draft_batches_api_ai_drafts_batches_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/ai/drafts/batches/{batch_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Draft Batch */
        get: operations["get_draft_batch_api_ai_drafts_batches__batch_id__get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/ai/drafts/batches/{batch_id}/accept": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Accept Draft Batch */
        post: operations["accept_draft_batch_api_ai_drafts_batches__batch_id__accept_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/ai/drafts/batches/{batch_id}/reapply": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Reapply Draft Batch */
        post: operations["reapply_draft_batch_api_ai_drafts_batches__batch_id__reapply_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/ai/drafts/batches/{batch_id}/reject": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Reject Draft Batch */
        post: operations["reject_draft_batch_api_ai_drafts_batches__batch_id__reject_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/ai/drafts/batches/{batch_id}/undo": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Undo Draft Batch */
        post: operations["undo_draft_batch_api_ai_drafts_batches__batch_id__undo_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/ai/drafts/overlay": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Drafts Overlay */
        get: operations["get_drafts_overlay_api_ai_drafts_overlay_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/ai/insights/weekly-review/current": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get Current Weekly Review
         * @description Return the current week using the daemon's local timezone and calendar boundaries.
         */
        get: operations["get_current_weekly_review_api_ai_insights_weekly_review_current_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/ai/instruction-proposals/{proposal_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Instruction Proposal */
        get: operations["get_instruction_proposal_api_ai_instruction_proposals__proposal_id__get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/ai/instruction-proposals/{proposal_id}/accept": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Accept Instruction Proposal */
        post: operations["accept_instruction_proposal_api_ai_instruction_proposals__proposal_id__accept_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/ai/instruction-proposals/{proposal_id}/reject": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Reject Instruction Proposal */
        post: operations["reject_instruction_proposal_api_ai_instruction_proposals__proposal_id__reject_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/ai/providers": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List Providers */
        get: operations["list_providers_api_ai_providers_get"];
        put?: never;
        /** Create Provider */
        post: operations["create_provider_api_ai_providers_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/ai/providers/catalog": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Provider Catalog */
        get: operations["get_provider_catalog_api_ai_providers_catalog_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/ai/providers/test": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Test Provider */
        post: operations["test_provider_api_ai_providers_test_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/ai/providers/{config_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Update Provider */
        put: operations["update_provider_api_ai_providers__config_id__put"];
        post?: never;
        /** Delete Provider */
        delete: operations["delete_provider_api_ai_providers__config_id__delete"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/ai/providers/{config_id}/activate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Activate Provider */
        post: operations["activate_provider_api_ai_providers__config_id__activate_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/ai/providers/{config_id}/models": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List Provider Models */
        get: operations["list_provider_models_api_ai_providers__config_id__models_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/ai/settings": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Settings */
        get: operations["get_settings_api_ai_settings_get"];
        /** Update Settings */
        put: operations["update_settings_api_ai_settings_put"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/ai/status": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Status */
        get: operations["get_status_api_ai_status_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/dashboards": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List Dashboards */
        get: operations["list_dashboards_api_dashboards_get"];
        put?: never;
        /** Create Dashboard */
        post: operations["create_dashboard_api_dashboards_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/dashboards/reorder": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Reorder Dashboards */
        post: operations["reorder_dashboards_api_dashboards_reorder_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/dashboards/starters": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Install Starters */
        post: operations["install_starters_api_dashboards_starters_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/dashboards/{dashboard_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Dashboard */
        get: operations["get_dashboard_api_dashboards__dashboard_id__get"];
        /** Update Dashboard */
        put: operations["update_dashboard_api_dashboards__dashboard_id__put"];
        post?: never;
        /** Delete Dashboard */
        delete: operations["delete_dashboard_api_dashboards__dashboard_id__delete"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/dashboards/{dashboard_id}/reset": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Reset Dashboard */
        post: operations["reset_dashboard_api_dashboards__dashboard_id__reset_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/dashboards/{dashboard_id}/widgets": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Create Widget */
        post: operations["create_widget_api_dashboards__dashboard_id__widgets_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/dashboards/{dashboard_id}/widgets/reorder": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Reorder Widgets */
        post: operations["reorder_widgets_api_dashboards__dashboard_id__widgets_reorder_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/dashboards/{dashboard_id}/widgets/{widget_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Update Widget */
        put: operations["update_widget_api_dashboards__dashboard_id__widgets__widget_id__put"];
        post?: never;
        /** Delete Widget */
        delete: operations["delete_widget_api_dashboards__dashboard_id__widgets__widget_id__delete"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/task-reviews": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Create Or Update Task Review */
        post: operations["create_or_update_task_review_api_task_reviews_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/tasks": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List Tasks */
        get: operations["list_tasks_api_tasks_get"];
        put?: never;
        /** Create Task */
        post: operations["create_task_api_tasks_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/tasks/completed": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Delete Completed Tasks */
        delete: operations["delete_completed_tasks_api_tasks_completed_delete"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/tasks/launcher": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Task Launcher */
        get: operations["task_launcher_api_tasks_launcher_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/tasks/statuses": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List Task Statuses */
        get: operations["list_task_statuses_api_tasks_statuses_get"];
        put?: never;
        /** Create Task Status */
        post: operations["create_task_status_api_tasks_statuses_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/tasks/statuses/{status_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Update Task Status */
        put: operations["update_task_status_api_tasks_statuses__status_id__put"];
        post?: never;
        /** Delete Task Status */
        delete: operations["delete_task_status_api_tasks_statuses__status_id__delete"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/tasks/{task_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Task By Id */
        get: operations["get_task_by_id_api_tasks__task_id__get"];
        /** Update Task */
        put: operations["update_task_api_tasks__task_id__put"];
        post?: never;
        /** Delete Task */
        delete: operations["delete_task_api_tasks__task_id__delete"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/tasks/{task_id}/clear-scheduled-sessions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Clear Scheduled Sessions */
        post: operations["clear_scheduled_sessions_api_tasks__task_id__clear_scheduled_sessions_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/tasks/{task_id}/stats": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Task Statistics */
        get: operations["get_task_statistics_api_tasks__task_id__stats_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/tasks/{task_id}/tree": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Task Tree */
        get: operations["get_task_tree_api_tasks__task_id__tree_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/workspace/capabilities": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Workspace Capabilities */
        get: operations["workspace_capabilities_api_workspace_capabilities_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/workspace/preferences": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read Preferences */
        get: operations["read_preferences_api_workspace_preferences_get"];
        /** Save Preferences */
        put: operations["save_preferences_api_workspace_preferences_put"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/calendar/compatibility-rows": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Calendar Compatibility Rows */
        get: operations["calendar_compatibility_rows_calendar_compatibility_rows_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/goal-reporting-context": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Reporting Context */
        get: operations["reporting_context_goal_reporting_context_get"];
        /** Change Reporting Context */
        put: operations["change_reporting_context_goal_reporting_context_put"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/goals": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read Goals */
        get: operations["read_goals_goals_get"];
        put?: never;
        /** Create Goal */
        post: operations["create_goal_goals_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/goals/{goal_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Edit Goal */
        put: operations["edit_goal_goals__goal_id__put"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/google-calendar/record-and-publish": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Record And Publish */
        post: operations["record_and_publish_google_calendar_record_and_publish_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/habits": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List Habits */
        get: operations["list_habits_habits_get"];
        put?: never;
        /** Create Habit */
        post: operations["create_habit_habits_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/habits/{habit_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Update Habit */
        put: operations["update_habit_habits__habit_id__put"];
        post?: never;
        /** Delete Habit */
        delete: operations["delete_habit_habits__habit_id__delete"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/habits/{habit_id}/log": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Log Habit Progress */
        post: operations["log_habit_progress_habits__habit_id__log_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/habits/{habit_id}/stats": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Habit Stats */
        get: operations["get_habit_stats_habits__habit_id__stats_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/idle/toggle": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Toggle Idle Detection */
        post: operations["toggle_idle_detection_idle_toggle_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/operations/{operation_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Operation */
        get: operations["get_operation_operations__operation_id__get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/rating-definitions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List Rating Definitions */
        get: operations["list_rating_definitions_rating_definitions_get"];
        put?: never;
        /** Create Rating Definition */
        post: operations["create_rating_definition_rating_definitions_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/rating-definitions/{def_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Update Rating Definition */
        put: operations["update_rating_definition_rating_definitions__def_id__put"];
        post?: never;
        /** Delete Rating Definition */
        delete: operations["delete_rating_definition_rating_definitions__def_id__delete"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/rating-entries": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Rating Entries */
        get: operations["get_rating_entries_rating_entries_get"];
        put?: never;
        /** Create Rating Entry */
        post: operations["create_rating_entry_rating_entries_post"];
        /** Delete Rating Entries */
        delete: operations["delete_rating_entries_rating_entries_delete"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/recorded-work": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Create Recorded Work */
        post: operations["create_recorded_work_recorded_work_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/recorded-work-progress": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Recorded Work Progress */
        get: operations["recorded_work_progress_recorded_work_progress_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/recorded-work/preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Preview Recorded Work */
        post: operations["preview_recorded_work_recorded_work_preview_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/recorded-work/{work_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Recorded Work */
        get: operations["get_recorded_work_recorded_work__work_id__get"];
        put?: never;
        post?: never;
        /** Delete Recorded Work */
        delete: operations["delete_recorded_work_recorded_work__work_id__delete"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/recorded-work/{work_id}/association": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Association Commit */
        post: operations["association_commit_recorded_work__work_id__association_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/recorded-work/{work_id}/association-preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Association Preview */
        post: operations["association_preview_recorded_work__work_id__association_preview_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/recorded-work/{work_id}/correction": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Saved Commit */
        post: operations["saved_commit_recorded_work__work_id__correction_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/recorded-work/{work_id}/correction-preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Saved Preview */
        post: operations["saved_preview_recorded_work__work_id__correction_preview_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/recorded-work/{work_id}/note": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Update Work Note */
        patch: operations["update_work_note_recorded_work__work_id__note_patch"];
        trace?: never;
    };
    "/revision/day-history": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Day History Overview */
        get: operations["get_day_history_overview_revision_day_history_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/revision/day-review": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Save Day Review */
        post: operations["save_day_review_revision_day_review_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/revision/day-summary": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Day Summary */
        get: operations["get_day_summary_revision_day_summary_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/scheduled-sessions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Create Scheduled Session */
        post: operations["create_scheduled_session_scheduled_sessions_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/scheduled-sessions/{plan_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Scheduled Session */
        get: operations["get_scheduled_session_scheduled_sessions__plan_id__get"];
        /** Update Scheduled Session */
        put: operations["update_scheduled_session_scheduled_sessions__plan_id__put"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/scheduled-sessions/{plan_id}/extend": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Extend Scheduled Session */
        post: operations["extend_scheduled_session_scheduled_sessions__plan_id__extend_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/scheduled-sessions/{plan_id}/removal": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Apply Plan Removal */
        post: operations["apply_plan_removal_scheduled_sessions__plan_id__removal_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/scheduled-sessions/{plan_id}/removal-preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Preview Plan Removal */
        get: operations["preview_plan_removal_scheduled_sessions__plan_id__removal_preview_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/sessions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List Sessions */
        get: operations["list_sessions_sessions_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/sessions/{session_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Session By Id */
        get: operations["get_session_by_id_sessions__session_id__get"];
        /** Update Session */
        put: operations["update_session_sessions__session_id__put"];
        post?: never;
        /** Delete Session */
        delete: operations["delete_session_sessions__session_id__delete"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/timer-focus/defaults": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Focus Defaults */
        get: operations["focus_defaults_timer_focus_defaults_get"];
        put?: never;
        /** Set Focus Defaults */
        post: operations["set_focus_defaults_timer_focus_defaults_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/timer-focus/initialize": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Focus Initialize */
        post: operations["focus_initialize_timer_focus_initialize_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/timer-notifications": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Notifications */
        get: operations["notifications_timer_notifications_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/timer-notifications/capability": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Notification Capability */
        get: operations["notification_capability_timer_notifications_capability_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/timer-notifications/{event_id}/ack": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Notification Ack */
        post: operations["notification_ack_timer_notifications__event_id__ack_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/timers": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List Timers */
        get: operations["list_timers_timers_get"];
        put?: never;
        /** Start Timer */
        post: operations["start_timer_timers_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/timers/correction-initialize": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Correction Initialize */
        post: operations["correction_initialize_timers_correction_initialize_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/timers/{timer_id}/correction": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Correction Commit */
        post: operations["correction_commit_timers__timer_id__correction_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/timers/{timer_id}/correction-preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Correction Preview */
        post: operations["correction_preview_timers__timer_id__correction_preview_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/timers/{timer_id}/discard": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Discard Timer */
        post: operations["discard_timer_timers__timer_id__discard_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/timers/{timer_id}/focus-action": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Focus Action */
        post: operations["focus_action_timers__timer_id__focus_action_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/timers/{timer_id}/focus-settings": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Focus Settings */
        post: operations["focus_settings_timers__timer_id__focus_settings_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/timers/{timer_id}/stop-commit": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Stop Commit */
        post: operations["stop_commit_timers__timer_id__stop_commit_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/timers/{timer_id}/stop-preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Stop Preview */
        post: operations["stop_preview_timers__timer_id__stop_preview_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/timers/{timer_id}/stop-review": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Stop Review */
        post: operations["stop_review_timers__timer_id__stop_review_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/timers/{timer_id}/{action}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Mutate Timer */
        post: operations["mutate_timer_timers__timer_id___action__post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/weekly-review": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Weekly Review */
        get: operations["weekly_review_weekly_review_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        /**
         * AIApplyResult
         * @description Shape of `AIDraftService.accept_items`/`reapply_batch`. Always 200 with per-item results
         *     (spec S7 "apply always returns 200") -- `completion_policies` reuses the EXISTING
         *     `CompletionPolicyPrompt` schema from the 2026-08-24 completion-policy feature, never
         *     reinvented (spec S7 explicit).
         */
        AIApplyResult: {
            /** Batch Id */
            batch_id: string;
            /** Batch Status */
            batch_status: string;
            /** Completion Policies */
            completion_policies?: components["schemas"]["CompletionPolicyPrompt"][];
            /** Items */
            items: components["schemas"]["AIDraftItemResult"][];
        };
        /**
         * AIChatMessageRequest
         * @description Body for `POST /conversations/{id}/messages`. `stream=True` switches the response to
         *     `text/event-stream` (spec S7) -- the response shape returned by the router differs, this
         *     schema does not.
         */
        AIChatMessageRequest: {
            /**
             * Stream
             * @default false
             */
            stream: boolean;
            /** Text */
            text: string;
        };
        /** AIChatMessageResponse */
        AIChatMessageResponse: {
            /** Content */
            content: string;
            /** Conversation Id */
            conversation_id: string;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Draft Batch Id */
            draft_batch_id?: string | null;
            /** Error */
            error?: string | null;
            /** Id */
            id: string;
            /** Input Tokens */
            input_tokens?: number | null;
            /** Latency Ms */
            latency_ms?: number | null;
            /** Model */
            model?: string | null;
            /** Output Tokens */
            output_tokens?: number | null;
            /** Position */
            position: number;
            /** Provider */
            provider?: string | null;
            /** Role */
            role: string;
            /** Tool Call Id */
            tool_call_id?: string | null;
            /** Tool Calls Json */
            tool_calls_json?: string | null;
            /** Tool Name */
            tool_name?: string | null;
        };
        /** AIConversationCreateRequest */
        AIConversationCreateRequest: {
            /** Intent */
            intent?: string | null;
            /** Provider Config Id */
            provider_config_id?: string | null;
            /** Title */
            title?: string | null;
        };
        /** AIConversationDetailResponse */
        AIConversationDetailResponse: {
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Id */
            id: string;
            /** Instruction Proposals */
            instruction_proposals?: components["schemas"]["AIInstructionProposalResponse"][];
            /** Intent */
            intent?: string | null;
            /** Is Archived */
            is_archived: boolean;
            /** Last Message At */
            last_message_at?: string | null;
            /** Message Count */
            message_count: number;
            /** Messages */
            messages?: components["schemas"]["AIChatMessageResponse"][];
            /** Provider Config Id */
            provider_config_id?: string | null;
            /** Title */
            title: string;
            /** Total Input Tokens */
            total_input_tokens: number;
            /** Total Output Tokens */
            total_output_tokens: number;
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
        };
        /** AIConversationResponse */
        AIConversationResponse: {
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Id */
            id: string;
            /** Intent */
            intent?: string | null;
            /** Is Archived */
            is_archived: boolean;
            /** Last Message At */
            last_message_at?: string | null;
            /** Message Count */
            message_count: number;
            /** Provider Config Id */
            provider_config_id?: string | null;
            /** Title */
            title: string;
            /** Total Input Tokens */
            total_input_tokens: number;
            /** Total Output Tokens */
            total_output_tokens: number;
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
        };
        /** AIConversationUpdateRequest */
        AIConversationUpdateRequest: {
            /** Is Archived */
            is_archived?: boolean | null;
            /** Title */
            title?: string | null;
        };
        /**
         * AIDraftBatchActionResult
         * @description Shape of `AIDraftService.reject_batch`/`undo_batch` (spec S7/S8).
         */
        AIDraftBatchActionResult: {
            /** Batch Id */
            batch_id: string;
            /** Batch Status */
            batch_status: string;
            /** Items */
            items: components["schemas"]["AIDraftItemResult"][];
        };
        /** AIDraftBatchDetailResponse */
        AIDraftBatchDetailResponse: {
            /** Conversation Id */
            conversation_id?: string | null;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Decided At */
            decided_at?: string | null;
            /** Id */
            id: string;
            /** Intent */
            intent?: string | null;
            /** Item Count */
            item_count: number;
            /** Items */
            items?: components["schemas"]["AIDraftItemResponse"][];
            /** Model */
            model?: string | null;
            /** Provider */
            provider?: string | null;
            /** Request Text */
            request_text?: string | null;
            /** Source Message Id */
            source_message_id?: string | null;
            /** Status */
            status: string;
            /** Summary */
            summary?: string | null;
            /** Undone At */
            undone_at?: string | null;
        };
        /**
         * AIDraftBatchItemsRequest
         * @description Body for accept/undo/reapply -- omit `item_ids` to act on every item in the batch.
         */
        AIDraftBatchItemsRequest: {
            /** Item Ids */
            item_ids?: string[] | null;
        };
        /** AIDraftBatchRejectRequest */
        AIDraftBatchRejectRequest: {
            /** Item Ids */
            item_ids?: string[] | null;
            /** Reason */
            reason?: string | null;
        };
        /** AIDraftBatchResponse */
        AIDraftBatchResponse: {
            /** Conversation Id */
            conversation_id?: string | null;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Decided At */
            decided_at?: string | null;
            /** Id */
            id: string;
            /** Intent */
            intent?: string | null;
            /** Item Count */
            item_count: number;
            /** Model */
            model?: string | null;
            /** Provider */
            provider?: string | null;
            /** Request Text */
            request_text?: string | null;
            /** Source Message Id */
            source_message_id?: string | null;
            /** Status */
            status: string;
            /** Summary */
            summary?: string | null;
            /** Undone At */
            undone_at?: string | null;
        };
        /**
         * AIDraftItemResponse
         * @description `proposed`/`baseline`/`applied_before`/`applied_after` are the parsed JSON snapshots
         *     (spec S4 item 6); `ui_kind`/`group_key` are read back out of `proposed` for badge display
         *     (spec S6) rather than re-derived by the frontend. `is_stale` is computed at read time,
         *     never stored (spec S4).
         */
        AIDraftItemResponse: {
            /** Applied After */
            applied_after?: {
                [key: string]: unknown;
            } | null;
            /** Applied Before */
            applied_before?: {
                [key: string]: unknown;
            } | null;
            /** Applied Entity Id */
            applied_entity_id?: string | null;
            /** Baseline */
            baseline?: {
                [key: string]: unknown;
            } | null;
            /** Batch Id */
            batch_id: string;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /**
             * Display Title
             * @default
             */
            display_title: string;
            /** Entity Type */
            entity_type: string;
            /** Error */
            error?: string | null;
            /** Group Key */
            group_key?: string | null;
            /** Id */
            id: string;
            /** Is Stale */
            is_stale: boolean;
            /** Op */
            op: string;
            /** Position */
            position: number;
            /** Proposed */
            proposed?: {
                [key: string]: unknown;
            };
            /** Rationale */
            rationale?: string | null;
            /** Status */
            status: string;
            /** Target Id */
            target_id?: string | null;
            /** Ui Kind */
            ui_kind?: string | null;
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
        };
        /** AIDraftItemResult */
        AIDraftItemResult: {
            /** Applied Entity Id */
            applied_entity_id?: string | null;
            /** Error */
            error?: string | null;
            /** Item Id */
            item_id: string;
            /** Status */
            status: string;
        };
        /**
         * AIDraftOverlayItemResponse
         * @description The calendar draft layer (spec S7 `GET /drafts/overlay`). `display.*_local` and `day_key`
         *     are server-computed local-day values -- the frontend must never slice `start_time[:10]`
         *     (that buckets by UTC).
         */
        AIDraftOverlayItemResponse: {
            /** Applied After */
            applied_after?: {
                [key: string]: unknown;
            } | null;
            /** Applied Before */
            applied_before?: {
                [key: string]: unknown;
            } | null;
            /** Applied Entity Id */
            applied_entity_id?: string | null;
            /** Baseline */
            baseline?: {
                [key: string]: unknown;
            } | null;
            /** Batch Id */
            batch_id: string;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Day Key */
            day_key: string;
            /** Display */
            display: {
                [key: string]: unknown;
            };
            /**
             * Display Title
             * @default
             */
            display_title: string;
            /** Entity Type */
            entity_type: string;
            /** Error */
            error?: string | null;
            /** Group Key */
            group_key?: string | null;
            /** Id */
            id: string;
            /** Is Stale */
            is_stale: boolean;
            /** Op */
            op: string;
            /** Position */
            position: number;
            /** Proposed */
            proposed?: {
                [key: string]: unknown;
            };
            /** Rationale */
            rationale?: string | null;
            /** Status */
            status: string;
            /** Target Id */
            target_id?: string | null;
            /** Ui Kind */
            ui_kind?: string | null;
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
        };
        /** AIInstructionProposalAcceptRequest */
        AIInstructionProposalAcceptRequest: {
            /** Instruction */
            instruction?: string | null;
        };
        /** AIInstructionProposalActionResponse */
        AIInstructionProposalActionResponse: {
            /** Message */
            message: string;
            proposal: components["schemas"]["AIInstructionProposalResponse"];
            settings?: components["schemas"]["AISettingsResponse"] | null;
        };
        /** AIInstructionProposalRejectRequest */
        AIInstructionProposalRejectRequest: {
            /** Reason */
            reason?: string | null;
        };
        /** AIInstructionProposalResponse */
        AIInstructionProposalResponse: {
            /** After Instructions */
            after_instructions: string;
            /** Base Hash */
            base_hash: string;
            /** Before Instructions */
            before_instructions: string;
            /** Conversation Id */
            conversation_id?: string | null;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Decided At */
            decided_at?: string | null;
            /** Id */
            id: string;
            /** Operation */
            operation: string;
            /** Proposed Instruction */
            proposed_instruction: string;
            /** Source Message Id */
            source_message_id?: string | null;
            /** Status */
            status: string;
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
        };
        /**
         * AIProviderConfigResponse
         * @description Never exposes `api_key_encrypted`; only whether one is set and its last 4 chars
         *     (spec S4 "API keys at rest").
         */
        AIProviderConfigResponse: {
            /** Api Key Last4 */
            api_key_last4?: string | null;
            /** Api Key Set */
            api_key_set: boolean;
            /** Base Url */
            base_url?: string | null;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Extra Params */
            extra_params?: {
                [key: string]: unknown;
            };
            /** Id */
            id: string;
            /** Is Active */
            is_active: boolean;
            /** Max Output Tokens */
            max_output_tokens: number;
            /** Model */
            model: string;
            /** Name */
            name: string;
            /** Provider */
            provider: string;
            /** Request Timeout Seconds */
            request_timeout_seconds: number;
            /** Sanitization Level */
            sanitization_level: string;
            /** Temperature */
            temperature: number;
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
            /** Use Native Openrouter */
            use_native_openrouter: boolean;
        };
        /** AIProviderCreateRequest */
        AIProviderCreateRequest: {
            /** Api Key */
            api_key?: string | null;
            /** Base Url */
            base_url?: string | null;
            /** Extra Params */
            extra_params?: {
                [key: string]: unknown;
            } | null;
            /**
             * Max Output Tokens
             * @default 4096
             */
            max_output_tokens: number;
            /** Model */
            model: string;
            /** Name */
            name: string;
            /** Provider */
            provider: string;
            /**
             * Request Timeout Seconds
             * @default 120
             */
            request_timeout_seconds: number;
            /**
             * Sanitization Level
             * @default standard
             */
            sanitization_level: string;
            /**
             * Temperature
             * @default 0
             */
            temperature: number;
            /**
             * Use Native Openrouter
             * @default false
             */
            use_native_openrouter: boolean;
        };
        /**
         * AIProviderInlineConfig
         * @description Unsaved provider config, for `POST /providers/test` without storing anything first.
         */
        AIProviderInlineConfig: {
            /** Api Key */
            api_key?: string | null;
            /** Base Url */
            base_url?: string | null;
            /** Extra Params */
            extra_params?: {
                [key: string]: unknown;
            } | null;
            /**
             * Max Output Tokens
             * @default 4096
             */
            max_output_tokens: number;
            /** Model */
            model: string;
            /** Provider */
            provider: string;
            /**
             * Request Timeout Seconds
             * @default 120
             */
            request_timeout_seconds: number;
            /**
             * Temperature
             * @default 0
             */
            temperature: number;
            /**
             * Use Native Openrouter
             * @default false
             */
            use_native_openrouter: boolean;
        };
        /**
         * AIProviderTestRequest
         * @description Exactly one of `config_id` / `inline_config` -- validated in the service.
         */
        AIProviderTestRequest: {
            /** Config Id */
            config_id?: string | null;
            inline_config?: components["schemas"]["AIProviderInlineConfig"] | null;
        };
        /** AIProviderTestResult */
        AIProviderTestResult: {
            /** Error */
            error?: string | null;
            /** Success */
            success: boolean;
        };
        /**
         * AIProviderUpdateRequest
         * @description Every field is optional and the router calls `model_dump(exclude_unset=True)` before
         *     forwarding to `AIProviderService.update_provider` -- an OMITTED `api_key` keeps the stored
         *     key, an explicit `""` clears it (spec S9.4).
         */
        AIProviderUpdateRequest: {
            /** Api Key */
            api_key?: string | null;
            /** Base Url */
            base_url?: string | null;
            /** Extra Params */
            extra_params?: {
                [key: string]: unknown;
            } | null;
            /** Max Output Tokens */
            max_output_tokens?: number | null;
            /** Model */
            model?: string | null;
            /** Name */
            name?: string | null;
            /** Provider */
            provider?: string | null;
            /** Request Timeout Seconds */
            request_timeout_seconds?: number | null;
            /** Sanitization Level */
            sanitization_level?: string | null;
            /** Temperature */
            temperature?: number | null;
            /** Use Native Openrouter */
            use_native_openrouter?: boolean | null;
        };
        /** AISettingsResponse */
        AISettingsResponse: {
            /** Batch Undo Retention Days */
            batch_undo_retention_days: number;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Custom Instructions */
            custom_instructions: string;
            /** Data Scope */
            data_scope?: {
                [key: string]: boolean;
            };
            /** Id */
            id: string;
            /** Maximum Daily Minutes */
            maximum_daily_minutes?: number | null;
            /** Minimum Break Minutes */
            minimum_break_minutes: number;
            /** Preferred Tags */
            preferred_tags: string[];
            /** Preview On Calendar */
            preview_on_calendar: boolean;
            /** Quickadd Fallback Enabled */
            quickadd_fallback_enabled: boolean;
            /** Redact Before Send */
            redact_before_send: boolean;
            /** Scheduling Day End */
            scheduling_day_end: string;
            /** Scheduling Day Start */
            scheduling_day_start: string;
            /** Scheduling Days */
            scheduling_days: string[];
            /** Scheduling Window Days */
            scheduling_window_days: number;
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
        };
        /** AISettingsUpdateRequest */
        AISettingsUpdateRequest: {
            /** Batch Undo Retention Days */
            batch_undo_retention_days?: number | null;
            /** Custom Instructions */
            custom_instructions?: string | null;
            /** Data Scope */
            data_scope?: {
                [key: string]: boolean;
            } | null;
            /** Maximum Daily Minutes */
            maximum_daily_minutes?: number | null;
            /** Minimum Break Minutes */
            minimum_break_minutes?: number | null;
            /** Preferred Tags */
            preferred_tags?: string[] | null;
            /** Preview On Calendar */
            preview_on_calendar?: boolean | null;
            /** Quickadd Fallback Enabled */
            quickadd_fallback_enabled?: boolean | null;
            /** Redact Before Send */
            redact_before_send?: boolean | null;
            /** Scheduling Day End */
            scheduling_day_end?: string | null;
            /** Scheduling Day Start */
            scheduling_day_start?: string | null;
            /** Scheduling Days */
            scheduling_days?: string[] | null;
            /** Scheduling Window Days */
            scheduling_window_days?: number | null;
        };
        /**
         * AIStatusResponse
         * @description Cheap navbar-badge call (spec S7).
         */
        AIStatusResponse: {
            /** Configured */
            configured: boolean;
            /** Default Provider */
            default_provider?: string | null;
            latest_batch?: components["schemas"]["AIDraftBatchResponse"] | null;
            /** Pending Draft Count */
            pending_draft_count: number;
            /** Quickadd Fallback Enabled */
            quickadd_fallback_enabled: boolean;
            /** Undoable Batch Count */
            undoable_batch_count: number;
        };
        /** ActiveStopReviewRead */
        ActiveStopReviewRead: {
            /** Cutoff */
            cutoff: string;
            /** Id */
            id: string;
            /** Timer Revision */
            timer_revision: number;
            /** Was Running */
            was_running: boolean;
        };
        /**
         * ActiveTimerGapRead
         * @description Stable read fields; keep the shared workspace's existing payload intact.
         */
        ActiveTimerGapRead: {
            /** Boundary Source */
            boundary_source: string;
            /** Decision */
            decision: string | null;
            /** Id */
            id: string;
            /** Onset */
            onset: string | null;
            /** Return At */
            return_at: string | null;
        } & {
            [key: string]: unknown;
        };
        /** ActiveTimerListRead */
        ActiveTimerListRead: {
            /** Idle Detection Enabled */
            idle_detection_enabled: boolean;
            /** Idle Threshold Seconds */
            idle_threshold_seconds: number;
            /** Observed At */
            observed_at: string;
            /** Revision */
            revision: number;
            /** Timers */
            timers: components["schemas"]["ActiveTimerRead"][];
        };
        /** ActiveTimerRead */
        ActiveTimerRead: {
            /** Elapsed Seconds */
            elapsed_seconds: number;
            /** Id */
            id: string;
            /** Idle Gaps */
            idle_gaps: components["schemas"]["ActiveTimerGapRead"][];
            /** Pause When Idle */
            pause_when_idle: boolean;
            /** Remaining Seconds */
            remaining_seconds: number | null;
            /** Revision */
            revision: number;
            /** Scheduled Session Id */
            scheduled_session_id: string | null;
            /**
             * State
             * @enum {string}
             */
            state: "running" | "paused" | "frozen";
            stop_review?: components["schemas"]["ActiveStopReviewRead"] | null;
            /** Task Id */
            task_id: string | null;
            /** Task Title */
            task_title: string | null;
        } & {
            [key: string]: unknown;
        };
        /** AgendaLegacyRead */
        AgendaLegacyRead: {
            /** Duration Seconds */
            duration_seconds: number | null;
            /** End Time */
            end_time: string | null;
            /** Extended Properties Json */
            extended_properties_json: string;
            /** External Provider */
            external_provider: string | null;
            /** External Sync Id */
            external_sync_id: string | null;
            /** Id */
            id: string;
            /**
             * Is Virtual
             * @default false
             * @constant
             */
            is_virtual: false;
            /**
             * Kind
             * @default legacy_uncertain
             * @constant
             */
            kind: "legacy_uncertain";
            /** Notes */
            notes: string | null;
            /** Occurrence Start */
            occurrence_start?: string | null;
            /** Review Skipped */
            review_skipped: boolean;
            /** Revision */
            revision: number;
            /** Series Task Id */
            series_task_id?: string | null;
            /**
             * Start Time
             * Format: date-time
             */
            start_time: string;
            /** Tags */
            tags: string;
            /** Task Id */
            task_id: string | null;
            /** Timezone */
            timezone: string;
        };
        /** AgendaProjectedPlanRead */
        AgendaProjectedPlanRead: {
            /** Duration Seconds */
            duration_seconds: number;
            /**
             * End Time
             * Format: date-time
             */
            end_time: string;
            /** Id */
            id: string;
            /**
             * Is Virtual
             * @default true
             * @constant
             */
            is_virtual: true;
            /**
             * Kind
             * @default scheduled_session
             * @constant
             */
            kind: "scheduled_session";
            /**
             * Notes
             * @default
             */
            notes: string;
            /**
             * Occurrence Start
             * Format: date-time
             */
            occurrence_start: string;
            /**
             * Original End
             * Format: date-time
             */
            original_end: string;
            /**
             * Original Start
             * Format: date-time
             */
            original_start: string;
            /** Projection Revision */
            projection_revision: string;
            /**
             * Review Skipped
             * @default false
             */
            review_skipped: boolean;
            /** Series Task Id */
            series_task_id: string;
            /**
             * Start Time
             * Format: date-time
             */
            start_time: string;
            /** Tags */
            tags: string;
            /** Task Id */
            task_id: string;
            /** Task Title */
            task_title: string;
            /** Title */
            title?: string | null;
        };
        /**
         * AgendaProviderPlanRead
         * @description Cached Google occurrence; capture is explicit, never a side effect of a native read.
         */
        AgendaProviderPlanRead: {
            /** Account Id */
            account_id: string;
            /** Calendar Id */
            calendar_id: string;
            /** Capture Occurrence Id */
            capture_occurrence_id: string;
            /** Destination Enabled */
            destination_enabled: boolean;
            /** Destination Id */
            destination_id: string;
            /** Duration Seconds */
            duration_seconds: number;
            /**
             * End Time
             * Format: date-time
             */
            end_time: string;
            /** Id */
            id: string;
            /**
             * Is Virtual
             * @default true
             * @constant
             */
            is_virtual: true;
            /**
             * Kind
             * @default scheduled_session
             * @constant
             */
            kind: "scheduled_session";
            /** Notes */
            notes: string | null;
            /** Occurrence Start */
            occurrence_start: string | null;
            /**
             * Original End
             * Format: date-time
             */
            original_end: string;
            /**
             * Original Start
             * Format: date-time
             */
            original_start: string;
            /**
             * Provider Backed
             * @default true
             * @constant
             */
            provider_backed: true;
            /** Read Only Reason */
            read_only_reason: string | null;
            /** Stale */
            stale: boolean;
            /**
             * Start Time
             * Format: date-time
             */
            start_time: string;
            /**
             * Tags
             * @default
             */
            tags: string;
            /** Task Id */
            task_id?: null;
            /** Title */
            title: string;
        };
        /** AgendaRead */
        AgendaRead: {
            /**
             * Basis
             * @default current
             * @constant
             */
            basis: "current";
            /** Items */
            items: (components["schemas"]["ScheduledSessionRead"] | components["schemas"]["AgendaProjectedPlanRead"] | components["schemas"]["AgendaProviderPlanRead"] | components["schemas"]["AgendaLegacyRead"] | components["schemas"]["AgendaRecordedWorkRead"])[];
            /**
             * Measurement At
             * Format: date-time
             */
            measurement_at: string;
            /** Task Titles */
            task_titles?: {
                [key: string]: string;
            } | null;
        };
        /** AgendaRecordedWorkRead */
        AgendaRecordedWorkRead: {
            /** Correction Lineage */
            correction_lineage?: {
                [key: string]: unknown;
            } | null;
            /** Duration Seconds */
            duration_seconds: number | null;
            /** End Time */
            end_time: string | null;
            /** Extended Properties Json */
            extended_properties_json: string;
            /** External Provider */
            external_provider: string | null;
            /** External Sync Id */
            external_sync_id: string | null;
            /** Id */
            id: string;
            /**
             * Is Virtual
             * @default false
             * @constant
             */
            is_virtual: false;
            /**
             * Kind
             * @default recorded_work
             * @constant
             */
            kind: "recorded_work";
            /** Notes */
            notes: string | null;
            /** Occurrence Start */
            occurrence_start?: string | null;
            /**
             * Provenance
             * @enum {string}
             */
            provenance: "manual" | "timer";
            /** Review Skipped */
            review_skipped: boolean;
            /** Revision */
            revision: number;
            /** Scheduled Session Id */
            scheduled_session_id: string | null;
            /** Series Task Id */
            series_task_id?: string | null;
            /**
             * Start Time
             * Format: date-time
             */
            start_time: string;
            /** Tags */
            tags: string;
            /** Task Id */
            task_id: string | null;
            /** Timer Id */
            timer_id?: string | null;
            /** Timer Segment Id */
            timer_segment_id?: string | null;
            /** Timezone */
            timezone: string;
        };
        /**
         * AnalyticsQuery
         * @description A saved widget IS one of these. Nothing client-specific belongs in here.
         */
        AnalyticsQuery: {
            /** @default bar */
            chart: components["schemas"]["ChartType"];
            comparison?: components["schemas"]["ComparisonSpec"] | null;
            date_range?: components["schemas"]["DateRange"];
            /**
             * Fill Gaps
             * @default false
             */
            fill_gaps: boolean;
            /** Filters */
            filters?: components["schemas"]["QueryFilter"][];
            /** Group By */
            group_by?: components["schemas"]["Dimension"][];
            /**
             * Limit
             * @default 200
             */
            limit: number;
            measure: components["schemas"]["Measure"];
            /** Plan Basis */
            plan_basis?: string | null;
            /** Plan Ids */
            plan_ids?: string[];
            /** @default value_desc */
            sort: components["schemas"]["SortKey"];
            source: components["schemas"]["QuerySource"];
            /** @default fan_out */
            tag_attribution: components["schemas"]["TagAttribution"];
        };
        /** AnalyticsQueryRequest */
        AnalyticsQueryRequest: {
            /** First Day Of Week */
            first_day_of_week?: number | null;
            query: components["schemas"]["AnalyticsQuery"];
            /** Timezone */
            timezone?: string | null;
        };
        /** AnalyticsQueryResponse */
        AnalyticsQueryResponse: {
            /** Columns */
            columns: components["schemas"]["ColumnSpec"][];
            comparison?: components["schemas"]["ComparisonMeta"] | null;
            /** Comparison Total */
            comparison_total?: number | null;
            meta: components["schemas"]["QueryMeta"];
            /** Row Count */
            row_count: number;
            /** Rows */
            rows: components["schemas"]["QueryRow"][];
            /** Total */
            total: number | null;
        };
        /**
         * CalendarCompatibilityRow
         * @description The bounded compatibility accounting cohort, not a session edit DTO.
         */
        CalendarCompatibilityRow: {
            /** Duration Seconds */
            duration_seconds: number | null;
            /** Id */
            id: string;
            /**
             * Start Time
             * Format: date-time
             */
            start_time: string;
            /** Tags */
            tags: string;
            /** Task Id */
            task_id: string | null;
        };
        /** CapabilityDimension */
        CapabilityDimension: {
            /** Label */
            label: string;
            value: components["schemas"]["Dimension"];
        };
        /** CapabilityFilterField */
        CapabilityFilterField: {
            /** Label */
            label: string;
            /** Value */
            value: string;
        };
        /** CapabilityMeasure */
        CapabilityMeasure: {
            /** Capabilities */
            capabilities?: {
                [key: string]: unknown;
            } | null;
            /** Label */
            label: string;
            /** Unit */
            unit: string;
            value: components["schemas"]["Measure"];
        };
        /** ChangeResult */
        ChangeResult: {
            /** Confirmation */
            confirmation?: string | null;
            /** Next After */
            next_after?: string[];
            /** Next Before */
            next_before?: string[];
            /** Preview From */
            preview_from?: string | null;
            /** Removed Exceptions */
            removed_exceptions?: components["schemas"]["EventFields"][];
            /** Removed Later Starts */
            removed_later_starts?: string[];
        };
        /**
         * ChartType
         * @enum {string}
         */
        ChartType: "tile" | "bar" | "line" | "doughnut" | "stacked_bar" | "table";
        /** ClearScheduledSessionsRequest */
        ClearScheduledSessionsRequest: {
            /**
             * Include Subtasks
             * @default false
             */
            include_subtasks: boolean;
            /** Session Ids */
            session_ids?: string[] | null;
        };
        /** ClearScheduledSessionsResponse */
        ClearScheduledSessionsResponse: {
            /** Deleted Count */
            deleted_count: number;
            /** Deleted Session Ids */
            deleted_session_ids: string[];
        };
        /** ColumnSpec */
        ColumnSpec: {
            dimension?: components["schemas"]["Dimension"] | null;
            /** Key */
            key: string;
            /**
             * Kind
             * @enum {string}
             */
            kind: "dimension" | "measure";
            /** Label */
            label: string;
            measure?: components["schemas"]["Measure"] | null;
            /** Unit */
            unit?: ("hours" | "minutes" | "count" | "percent" | "score") | null;
        };
        /** ComparisonMeta */
        ComparisonMeta: {
            /**
             * Alignment
             * @enum {string}
             */
            alignment: "scalar" | "by_key" | "positional";
            /**
             * Dropped Keys
             * @default 0
             */
            dropped_keys: number;
            /** Label */
            label: string;
            mode: components["schemas"]["ComparisonMode"];
            /** Range End Utc */
            range_end_utc: string | null;
            /** Range Start Utc */
            range_start_utc: string | null;
        };
        /**
         * ComparisonMode
         * @enum {string}
         */
        ComparisonMode: "none" | "previous_period" | "same_period_last_year" | "custom";
        /**
         * ComparisonSpec
         * @description Per-widget baseline period (statistics dashboards, slice 4).
         *
         *     Dates are LOCAL `YYYY-MM-DD`, like `DateRange` -- the comparison window is resolved on
         *     local calendar dates and only then converted to UTC, so a DST boundary inside the shifted
         *     window cannot slide session buckets by an hour.
         */
        ComparisonSpec: {
            /** End Date */
            end_date?: string | null;
            /** @default none */
            mode: components["schemas"]["ComparisonMode"];
            /** Start Date */
            start_date?: string | null;
        };
        /** CompletionPolicyPrompt */
        CompletionPolicyPrompt: {
            /** Reason */
            reason: string;
            /** Scheduled Seconds */
            scheduled_seconds: number;
            /** Scheduled Sessions */
            scheduled_sessions: components["schemas"]["ScheduledSessionInfo"][];
            /**
             * Subtask Protected Plan Count
             * @default 0
             */
            subtask_protected_plan_count: number;
            /** Subtask Scheduled Count */
            subtask_scheduled_count: number;
            /** Task Id */
            task_id: string;
            /** Task Title */
            task_title: string;
        };
        /** CorrectionBufferedTarget */
        CorrectionBufferedTarget: {
            /**
             * @description discriminator enum property added by openapi-typescript
             * @enum {string}
             */
            kind: "buffered";
            /** Segment Id */
            segment_id: string;
        };
        /** CorrectionCommitRequest */
        CorrectionCommitRequest: {
            /** Operation Id */
            operation_id: string;
            /** Preview */
            preview: components["schemas"]["CorrectionEnvelope"] | components["schemas"]["DatedCorrectionEnvelope"] | components["schemas"]["ExclusionEnvelope"] | components["schemas"]["SavedCorrectionEnvelope"];
        };
        /** CorrectionEnvelope */
        CorrectionEnvelope: {
            /**
             * Action
             * @constant
             */
            action: "step_start";
            after: components["schemas"]["CorrectionInterval"];
            before: components["schemas"]["CorrectionInterval"];
            /** Cutoff */
            cutoff: string;
            /** Dependency Digest */
            dependency_digest: string;
            /** Duration Seconds */
            duration_seconds: number;
            request: components["schemas"]["CorrectionPreviewRequest"];
            /** Resource */
            resource: string;
            /** Schema Version */
            schema_version: number;
            /** Signature */
            signature: string;
            /** Timer Revision */
            timer_revision: number;
            /** Warnings */
            warnings: string[];
        };
        /** CorrectionExclude */
        CorrectionExclude: {
            /** End Local Datetime */
            end_local_datetime: string;
            /** End Offset Seconds */
            end_offset_seconds: number;
            /** End Utc */
            end_utc: string;
            /**
             * @description discriminator enum property added by openapi-typescript
             * @enum {string}
             */
            kind: "exclude";
            /** Start Local Datetime */
            start_local_datetime: string;
            /** Start Offset Seconds */
            start_offset_seconds: number;
            /** Start Utc */
            start_utc: string;
            /** Timezone */
            timezone: string;
        };
        /** CorrectionFragment */
        CorrectionFragment: {
            /** End Utc */
            end_utc: string;
            /** Running */
            running: boolean;
            /** Segment Id */
            segment_id: string;
            /** Source Segment Id */
            source_segment_id: string;
            /** Start Utc */
            start_utc: string;
        };
        /** CorrectionInitializeRequest */
        CorrectionInitializeRequest: {
            /** Operation Id */
            operation_id: string;
        };
        /** CorrectionInterval */
        CorrectionInterval: {
            /** End Utc */
            end_utc: string;
            /** Start Utc */
            start_utc: string;
        };
        /** CorrectionPresentation */
        CorrectionPresentation: {
            /** After Duration Seconds */
            after_duration_seconds: string;
            /** After Local */
            after_local: string;
            /** After Local Day */
            after_local_day: string;
            /** Before Duration Seconds */
            before_duration_seconds: string;
            /** Before Local */
            before_local: string;
            /** Before Local Day */
            before_local_day: string;
            /**
             * Day Rebucket
             * @enum {string}
             */
            day_rebucket: "True" | "False";
            /** Timezone */
            timezone: string;
        };
        /**
         * CorrectionPreviewRequest
         * @description Strict explicit target/change request; old step dumps gain no defaults.
         */
        CorrectionPreviewRequest: {
            /** Change */
            change: components["schemas"]["CorrectionStartStep"] | components["schemas"]["CorrectionSetStart"] | components["schemas"]["CorrectionExclude"];
            /** Target */
            target: components["schemas"]["CorrectionRunningTarget"] | components["schemas"]["CorrectionBufferedTarget"] | components["schemas"]["CorrectionSavedTarget"] | components["schemas"]["CorrectionSelection"];
        };
        /** CorrectionRunningTarget */
        CorrectionRunningTarget: {
            /**
             * @description discriminator enum property added by openapi-typescript
             * @enum {string}
             */
            kind: "running";
            /** Segment Id */
            segment_id: string;
        };
        /** CorrectionSavedTarget */
        CorrectionSavedTarget: {
            /** Expected Revision */
            expected_revision: number;
            /**
             * @description discriminator enum property added by openapi-typescript
             * @enum {string}
             */
            kind: "saved";
            /** Work Id */
            work_id: string;
        };
        /** CorrectionSelection */
        CorrectionSelection: {
            /**
             * @description discriminator enum property added by openapi-typescript
             * @enum {string}
             */
            kind: "selection";
            /** Targets */
            targets: (components["schemas"]["CorrectionRunningTarget"] | components["schemas"]["CorrectionBufferedTarget"] | components["schemas"]["CorrectionSavedTarget"])[];
        };
        /** CorrectionSetStart */
        CorrectionSetStart: {
            /**
             * @description discriminator enum property added by openapi-typescript
             * @enum {string}
             */
            kind: "set_start";
            /** Local Datetime */
            local_datetime: string;
            /** Offset Seconds */
            offset_seconds: number;
            /** Start Utc */
            start_utc: string;
            /** Timezone */
            timezone: string;
        };
        /** CorrectionStartStep */
        CorrectionStartStep: {
            /** Credited Delta Seconds */
            credited_delta_seconds: number;
            /**
             * @description discriminator enum property added by openapi-typescript
             * @enum {string}
             */
            kind: "step_start";
        };
        /** DashboardCreate */
        DashboardCreate: {
            /** Name */
            name: string;
        };
        /** DashboardDetailRead */
        DashboardDetailRead: {
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Id */
            id: string;
            /** Is Seeded */
            is_seeded: boolean;
            /** Name */
            name: string;
            /** Position */
            position: number;
            /** Slug */
            slug: string;
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
            /**
             * Widget Count
             * @default 0
             */
            widget_count: number;
            /**
             * Widgets
             * @default []
             */
            widgets: components["schemas"]["WidgetRead"][];
        };
        /** DashboardListResponse */
        DashboardListResponse: {
            /** Can Add Starters */
            can_add_starters: boolean;
            /** Dashboards */
            dashboards: components["schemas"]["DashboardRead"][];
        };
        /** DashboardRead */
        DashboardRead: {
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Id */
            id: string;
            /** Is Seeded */
            is_seeded: boolean;
            /** Name */
            name: string;
            /** Position */
            position: number;
            /** Slug */
            slug: string;
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
            /**
             * Widget Count
             * @default 0
             */
            widget_count: number;
        };
        /** DashboardReorderRequest */
        DashboardReorderRequest: {
            /** Dashboard Ids */
            dashboard_ids: string[];
        };
        /** DashboardStarterRequest */
        DashboardStarterRequest: {
            /**
             * Action
             * @enum {string}
             */
            action: "add" | "restore";
        };
        /** DashboardUpdate */
        DashboardUpdate: {
            /** Name */
            name?: string | null;
            /** Position */
            position?: number | null;
        };
        /** DateRange */
        DateRange: {
            /** End Date */
            end_date?: string | null;
            /** @default all_time */
            preset: components["schemas"]["RangePreset"];
            /** Start Date */
            start_date?: string | null;
        };
        /** DatedCorrectionEnvelope */
        DatedCorrectionEnvelope: {
            /**
             * Action
             * @constant
             */
            action: "set_start";
            after: components["schemas"]["CorrectionInterval"];
            before: components["schemas"]["CorrectionInterval"];
            /** Cutoff */
            cutoff: string;
            /** Dependency Digest */
            dependency_digest: string;
            /** Duration Seconds */
            duration_seconds: number;
            presentation: components["schemas"]["CorrectionPresentation"];
            request: components["schemas"]["CorrectionPreviewRequest"];
            /** Resource */
            resource: string;
            /** Schema Version */
            schema_version: number;
            /** Signature */
            signature: string;
            /** Timer Revision */
            timer_revision: number;
            /** Warnings */
            warnings: string[];
        };
        /** DayReview */
        DayReview: {
            /**
             * Created At
             * Format: date-time
             */
            created_at?: string;
            /** Date Str */
            date_str: string;
            /** Friction */
            friction?: string | null;
            /** Highlights */
            highlights?: string | null;
            /** Id */
            id?: string;
            /** Notes */
            notes?: string | null;
            /**
             * Rating
             * @default 3
             */
            rating: number;
            /**
             * Review Skipped
             * @default false
             */
            review_skipped: boolean;
        };
        /**
         * DayReviewCreate
         * @description A day review addressed by its local calendar date.
         *
         *     The date is deliberately a strict local ``YYYY-MM-DD`` value rather than a datetime or a
         *     database UUID: it is the natural key used by the revision UI and by AI draft staleness
         *     checks. Text limits keep both the API and the AI proposal path on the same contract.
         */
        DayReviewCreate: {
            /** Date Str */
            date_str: string;
            /**
             * Friction
             * @default
             */
            friction: string | null;
            /**
             * Highlights
             * @default
             */
            highlights: string | null;
            /**
             * Notes
             * @default
             */
            notes: string | null;
            /**
             * Rating
             * @default 3
             */
            rating: number | null;
            /**
             * Review Skipped
             * @default false
             */
            review_skipped: boolean | null;
        };
        /**
         * Dimension
         * @enum {string}
         */
        Dimension: "plan_id" | "day" | "week" | "month" | "hour_of_day" | "weekday" | "tag" | "category" | "task" | "status" | "priority" | "habit" | "rating_type" | "estimation_bucket";
        /** DiscardTimerRequest */
        DiscardTimerRequest: {
            /** Expected Revision */
            expected_revision: number;
            /** Operation Id */
            operation_id: string;
        };
        /** EventChange */
        EventChange: {
            /**
             * Action
             * @default edit
             * @enum {string}
             */
            action: "edit" | "delete";
            /** Confirmation */
            confirmation?: string | null;
            fields?: components["schemas"]["EventPatch"];
            /** Revision */
            revision: number;
            /**
             * Scope
             * @default this
             * @enum {string}
             */
            scope: "this" | "following" | "all";
        };
        /** EventFields */
        EventFields: {
            /**
             * End Date
             * Format: date
             */
            end_date: string;
            /**
             * Notes
             * @default
             */
            notes: string;
            /**
             * Start Date
             * Format: date
             */
            start_date: string;
            /** Title */
            title: string;
        };
        /** EventInput */
        EventInput: {
            /**
             * End Date
             * Format: date
             */
            end_date: string;
            /**
             * Notes
             * @default
             */
            notes: string;
            repeat?: components["schemas"]["Repeat"] | null;
            /**
             * Start Date
             * Format: date
             */
            start_date: string;
            /** Title */
            title: string;
        };
        /** EventOccurrence */
        EventOccurrence: {
            /**
             * End Date
             * Format: date
             */
            end_date: string;
            /** First */
            first: boolean;
            /** Id */
            id: string;
            /**
             * Notes
             * @default
             */
            notes: string;
            /** Recurring */
            recurring: boolean;
            repeat?: components["schemas"]["Repeat"] | null;
            /** Revision */
            revision: number;
            /**
             * Start Date
             * Format: date
             */
            start_date: string;
            /** Title */
            title: string;
        };
        /** EventPatch */
        EventPatch: {
            /** End Date */
            end_date?: string | null;
            /** Notes */
            notes?: string | null;
            repeat?: components["schemas"]["Repeat"] | null;
            /** Start Date */
            start_date?: string | null;
            /** Title */
            title?: string | null;
        };
        /** ExclusionEnvelope */
        ExclusionEnvelope: {
            /**
             * Action
             * @constant
             */
            action: "exclude";
            /** After */
            after: components["schemas"]["CorrectionFragment"][];
            /** Already Uncredited Seconds */
            already_uncredited_seconds: number;
            /** Before */
            before: components["schemas"]["CorrectionFragment"][];
            /** Cutoff */
            cutoff: string;
            /** Dependency Digest */
            dependency_digest: string;
            /** Removed Seconds */
            removed_seconds: number;
            request: components["schemas"]["CorrectionPreviewRequest"];
            /** Resource */
            resource: string;
            /** Schema Version */
            schema_version: number;
            /** Signature */
            signature: string;
            /** Timer Revision */
            timer_revision: number;
            /** Unselected Covered Seconds */
            unselected_covered_seconds: number;
            /** Warnings */
            warnings: string[];
        };
        /**
         * FilterField
         * @enum {string}
         */
        FilterField: "day" | "week" | "month" | "hour_of_day" | "weekday" | "tag" | "category" | "task" | "status" | "priority" | "habit" | "rating_type" | "estimation_bucket" | "notes" | "task_parent" | "has_task" | "duration_seconds" | "session_time_relative" | "provenance" | "rating_score";
        /**
         * FilterOp
         * @enum {string}
         */
        FilterOp: "eq" | "neq" | "in" | "not_in" | "contains" | "gt" | "gte" | "lt" | "lte" | "is_null" | "is_not_null";
        /** FocusActionRequest */
        FocusActionRequest: {
            /**
             * Action
             * @enum {string}
             */
            action: "take_break" | "keep_working" | "resume_work";
            /** Expected Generation */
            expected_generation: number;
            /** Expected Revision */
            expected_revision: number;
            /** Operation Id */
            operation_id: string;
        };
        /** FocusDefaultsRequest */
        FocusDefaultsRequest: {
            /**
             * Behavior
             * @enum {string}
             */
            behavior: "notify_only" | "automatic_break";
            /** Break Minutes */
            break_minutes: number;
            /** Enabled */
            enabled: boolean;
            /** Expected Revision */
            expected_revision: number;
            /** Operation Id */
            operation_id: string;
            /** Sound Enabled */
            sound_enabled: boolean;
            /** Work Minutes */
            work_minutes: number;
        };
        /** FocusInitializeRequest */
        FocusInitializeRequest: {
            /** Operation Id */
            operation_id: string;
        };
        /** FocusSettingsRequest */
        FocusSettingsRequest: {
            /**
             * Behavior
             * @enum {string}
             */
            behavior: "notify_only" | "automatic_break";
            /** Break Minutes */
            break_minutes: number;
            /** Enabled */
            enabled: boolean;
            /** Expected Revision */
            expected_revision: number;
            /** Operation Id */
            operation_id: string;
            /** Work Minutes */
            work_minutes: number;
        };
        /** GoalCreate */
        GoalCreate: {
            /**
             * Cadence
             * @enum {string}
             */
            cadence: "day" | "week" | "total";
            /**
             * Direction
             * @default at_least
             * @enum {string}
             */
            direction: "at_least" | "at_most";
            /**
             * Enabled
             * @default true
             */
            enabled: boolean;
            /** First Day Of Week */
            first_day_of_week?: number | null;
            /**
             * Include Descendants
             * @default false
             */
            include_descendants: boolean;
            /** Operation Id */
            operation_id: string;
            /**
             * Owner Kind
             * @enum {string}
             */
            owner_kind: "global" | "task";
            /** Start Date */
            start_date?: string | null;
            /** Target Seconds */
            target_seconds: number;
            /** Task Id */
            task_id?: string | null;
            /** Timezone */
            timezone?: string | null;
        };
        /** GoalEdit */
        GoalEdit: {
            /**
             * Direction
             * @default at_least
             * @enum {string}
             */
            direction: "at_least" | "at_most";
            /**
             * Enabled
             * @default true
             */
            enabled: boolean;
            /** Expected Revision */
            expected_revision: number;
            /**
             * Include Descendants
             * @default false
             */
            include_descendants: boolean;
            /** Operation Id */
            operation_id: string;
            /** Start Date */
            start_date?: string | null;
            /** Target Seconds */
            target_seconds: number;
        };
        /** HTTPValidationError */
        HTTPValidationError: {
            /** Detail */
            detail?: components["schemas"]["ValidationError"][];
        };
        /** Habit */
        Habit: {
            /**
             * Color
             * @default #10b981
             */
            color: string;
            /**
             * Created At
             * Format: date-time
             */
            created_at?: string;
            /**
             * Frequency
             * @default Every day
             */
            frequency: string;
            /**
             * Habit Type
             * @default boolean
             */
            habit_type: string;
            /** Id */
            id?: string;
            /** Name */
            name: string;
            /** Reminder Time */
            reminder_time?: string | null;
            /**
             * Target Value
             * @default 1
             */
            target_value: number;
            /**
             * Unit
             * @default
             */
            unit: string;
        };
        /** HabitCreate */
        HabitCreate: {
            /**
             * Color
             * @default #10b981
             */
            color: string;
            /**
             * Effective From
             * @description Local YYYY-MM-DD for target history; omitted uses server day.
             */
            effective_from?: string | null;
            /**
             * Frequency
             * @default Every day
             */
            frequency: string;
            /**
             * Habit Type
             * @default boolean
             */
            habit_type: string;
            /** Name */
            name: string;
            /** Reminder Time */
            reminder_time?: string | null;
            /**
             * Target Value
             * @default 1
             */
            target_value: number;
            /**
             * Unit
             * @default
             */
            unit: string;
        };
        /** HabitLogRequest */
        HabitLogRequest: {
            /** Date Str */
            date_str: string;
            /** Delta Value */
            delta_value?: number | null;
            /** Set Value */
            set_value?: number | null;
            /** Status */
            status?: string | null;
        };
        /** HabitUpdate */
        HabitUpdate: {
            /** Color */
            color?: string | null;
            /**
             * Effective From
             * @description Local YYYY-MM-DD for target history; omitted uses server day.
             */
            effective_from?: string | null;
            /** Frequency */
            frequency?: string | null;
            /** Habit Type */
            habit_type?: string | null;
            /** Name */
            name?: string | null;
            /** Reminder Time */
            reminder_time?: string | null;
            /** Target Value */
            target_value?: number | null;
            /** Unit */
            unit?: string | null;
        };
        /** IdleToggleRequest */
        IdleToggleRequest: {
            /** Enabled */
            enabled?: boolean | null;
        };
        /**
         * LegacySessionRead
         * @description The pre-Agenda row shape; never expose storage-only fields to legacy editors.
         */
        LegacySessionRead: {
            /** Duration Seconds */
            duration_seconds: number | null;
            /** End Time */
            end_time: string | null;
            /** Extended Properties Json */
            extended_properties_json: string;
            /** External Provider */
            external_provider: string | null;
            /** External Sync Id */
            external_sync_id: string | null;
            /** Id */
            id: string;
            /** Notes */
            notes: string | null;
            /** Review Skipped */
            review_skipped: boolean;
            /**
             * Start Time
             * Format: date-time
             */
            start_time: string;
            /** Tags */
            tags: string;
            /** Task Id */
            task_id: string | null;
            /** Timezone */
            timezone: string;
        };
        /**
         * Measure
         * @enum {string}
         */
        Measure: "inside_scheduled_task_time" | "outside_scheduled_task_time" | "plan_fill" | "summed_recorded_work" | "recorded_task_time" | "elapsed_recorded_time" | "unassigned_recorded_time" | "sum_duration" | "session_count" | "avg_session_length" | "task_count" | "completion_rate" | "avg_rating" | "habit_completion_rate" | "estimation_accuracy" | "sum_estimated_duration";
        /** PlanProgress */
        PlanProgress: {
            fill: components["schemas"]["AnalyticsQueryResponse"];
            inside: components["schemas"]["AnalyticsQueryResponse"];
            outside: components["schemas"]["AnalyticsQueryResponse"];
        };
        /** PlanRemovalRequest */
        PlanRemovalRequest: {
            /**
             * Action
             * @enum {string}
             */
            action: "delete_everything" | "squeeze" | "remove_schedule";
            /** Consent Token */
            consent_token: string;
            /** Operation Id */
            operation_id: string;
        };
        /** QueryCapabilitiesResponse */
        QueryCapabilitiesResponse: {
            /** Sources */
            sources: components["schemas"]["SourceCapabilities"][];
            /**
             * Sql Enabled
             * @default false
             */
            sql_enabled: boolean;
        };
        /**
         * QueryContextRequest
         * @description Request-scoped context that isn't part of a saved widget definition.
         */
        QueryContextRequest: {
            /** First Day Of Week */
            first_day_of_week?: number | null;
            /** Timezone */
            timezone?: string | null;
        };
        /** QueryFilter */
        QueryFilter: {
            field: components["schemas"]["FilterField"];
            /** @default eq */
            op: components["schemas"]["FilterOp"];
            /** Values */
            values?: (string | number | boolean)[];
        };
        /** QueryMeta */
        QueryMeta: {
            /** Attributed Total Seconds */
            attributed_total_seconds?: number | null;
            /** Basis */
            basis?: string | null;
            /** Cohort */
            cohort?: string | null;
            /** Cohort Count */
            cohort_count?: number | null;
            /** Cohort Predicate */
            cohort_predicate?: {
                [key: string]: unknown;
            }[] | null;
            /** Elapsed Ms */
            elapsed_ms: number;
            /** First Day Of Week */
            first_day_of_week: number;
            /** Measurement At */
            measurement_at?: string | null;
            /** Non Additive */
            non_additive?: boolean | null;
            /** Physical Cohort Seconds */
            physical_cohort_seconds?: number | null;
            /** Range End Utc */
            range_end_utc: string | null;
            /** Range Start Utc */
            range_start_utc: string | null;
            tag_attribution: components["schemas"]["TagAttribution"];
            /** Timezone */
            timezone: string;
            /** Totals Overlap */
            totals_overlap: boolean;
            /** Truncated */
            truncated: boolean;
            /**
             * Warnings
             * @default []
             */
            warnings: string[];
        };
        /** QueryRow */
        QueryRow: {
            /** Comparison Value */
            comparison_value?: number | null;
            /** Count */
            count: number;
            /** Delta */
            delta?: number | null;
            /** Delta Pct */
            delta_pct?: number | null;
            /** Keys */
            keys: string[];
            /** Labels */
            labels: string[];
            /** Physical Cohort Seconds */
            physical_cohort_seconds?: number | null;
            /** Value */
            value: number | null;
            /** Value Seconds */
            value_seconds?: number | null;
        };
        /**
         * QuerySource
         * @enum {string}
         */
        QuerySource: "recorded_work" | "sessions" | "tasks" | "habit_logs" | "day_reviews" | "rating_entries";
        /**
         * RangePreset
         * @enum {string}
         */
        RangePreset: "all_time" | "today" | "yesterday" | "last_7_days" | "last_14_days" | "last_30_days" | "this_week" | "this_month" | "custom";
        /** RatingDefinition */
        RatingDefinition: {
            /**
             * Created At
             * Format: date-time
             */
            created_at?: string;
            /** Description */
            description?: string | null;
            /** Id */
            id?: string;
            /**
             * Is Required
             * @default false
             */
            is_required: boolean;
            /**
             * Max Score
             * @default 10
             */
            max_score: number;
            /**
             * Min Score
             * @default 1
             */
            min_score: number;
            /** Name */
            name: string;
            /**
             * Target Type
             * @default session
             */
            target_type: string;
        };
        /** RatingDefinitionCreate */
        RatingDefinitionCreate: {
            /** Description */
            description?: string | null;
            /**
             * Is Required
             * @default false
             */
            is_required: boolean;
            /**
             * Max Score
             * @default 10
             */
            max_score: number;
            /**
             * Min Score
             * @default 1
             */
            min_score: number;
            /** Name */
            name: string;
            /**
             * Target Type
             * @default session
             */
            target_type: string;
        };
        /** RatingDefinitionUpdate */
        RatingDefinitionUpdate: {
            /** Description */
            description?: string | null;
            /** Is Required */
            is_required?: boolean | null;
            /** Max Score */
            max_score?: number | null;
            /** Min Score */
            min_score?: number | null;
            /** Name */
            name?: string | null;
            /** Target Type */
            target_type?: string | null;
        };
        /** RatingEntry */
        RatingEntry: {
            /**
             * Created At
             * Format: date-time
             */
            created_at?: string;
            /**
             * Dismissed
             * @default false
             */
            dismissed: boolean;
            /** Id */
            id?: string;
            /** Notes */
            notes?: string | null;
            /** Rating Definition Id */
            rating_definition_id: string;
            /**
             * Score
             * @default 0
             */
            score: number | null;
            /** Target Id */
            target_id: string;
            /** Target Type */
            target_type: string;
        };
        /** RatingEntryCreate */
        RatingEntryCreate: {
            /**
             * Dismissed
             * @default false
             */
            dismissed: boolean | null;
            /** Notes */
            notes?: string | null;
            /** Rating Definition Id */
            rating_definition_id: string;
            /**
             * Score
             * @default 0
             */
            score: number | null;
            /** Target Id */
            target_id: string;
            /** Target Type */
            target_type: string;
        };
        /**
         * RecordAndPublishCreate
         * @description Native recording consent plus an explicit, generation-bound publication choice.
         */
        RecordAndPublishCreate: {
            /**
             * Acknowledge Existing Work
             * @default false
             */
            acknowledge_existing_work: boolean;
            /** Consent Token */
            consent_token: string;
            /**
             * End Time
             * Format: date-time
             */
            end_time: string;
            /** Expected Plan Revision */
            expected_plan_revision?: number | null;
            /** Expected Projection Revision */
            expected_projection_revision?: string | null;
            /** Notes */
            notes?: string | null;
            /** Operation Id */
            operation_id: string;
            /**
             * Publication Consent
             * @constant
             */
            publication_consent: true;
            /** Publication Destination Id */
            publication_destination_id: string;
            /** Publication Title */
            publication_title?: string | null;
            /** Scheduled Session Id */
            scheduled_session_id?: string | null;
            /**
             * Start Time
             * Format: date-time
             */
            start_time: string;
            /**
             * Tags
             * @default
             */
            tags: string;
            /** Task Id */
            task_id?: string | null;
        };
        /**
         * RecordedWorkCreate
         * @description Explicit manual work; legacy session input deliberately stays separate.
         */
        RecordedWorkCreate: {
            /**
             * Acknowledge Existing Work
             * @default false
             */
            acknowledge_existing_work: boolean;
            /** Consent Token */
            consent_token?: string | null;
            /**
             * End Time
             * Format: date-time
             */
            end_time: string;
            /** Expected Plan Revision */
            expected_plan_revision?: number | null;
            /** Expected Projection Revision */
            expected_projection_revision?: string | null;
            /** Notes */
            notes?: string | null;
            /** Operation Id */
            operation_id?: string | null;
            /** Scheduled Session Id */
            scheduled_session_id?: string | null;
            /**
             * Start Time
             * Format: date-time
             */
            start_time: string;
            /**
             * Tags
             * @default
             */
            tags: string;
            /** Task Id */
            task_id?: string | null;
        };
        /** RecordedWorkCreated */
        RecordedWorkCreated: {
            /** Correction Lineage */
            correction_lineage?: {
                [key: string]: unknown;
            } | null;
            /** Duration Seconds */
            duration_seconds: number | null;
            /** End Time */
            end_time: string | null;
            /** Extended Properties Json */
            extended_properties_json: string;
            /** External Provider */
            external_provider: string | null;
            /** External Sync Id */
            external_sync_id: string | null;
            /** Id */
            id: string;
            /**
             * Is Virtual
             * @default false
             * @constant
             */
            is_virtual: false;
            /**
             * Kind
             * @default recorded_work
             * @constant
             */
            kind: "recorded_work";
            linked_plan?: components["schemas"]["ScheduledSessionRead"] | null;
            /** Notes */
            notes: string | null;
            /** Occurrence Start */
            occurrence_start?: string | null;
            /**
             * Provenance
             * @enum {string}
             */
            provenance: "manual" | "timer";
            /** Review Skipped */
            review_skipped: boolean;
            /** Revision */
            revision: number;
            /** Scheduled Session Id */
            scheduled_session_id: string | null;
            /** Series Task Id */
            series_task_id?: string | null;
            /**
             * Start Time
             * Format: date-time
             */
            start_time: string;
            /** Tags */
            tags: string;
            /** Task Id */
            task_id: string | null;
            /** Timer Id */
            timer_id?: string | null;
            /** Timer Segment Id */
            timer_segment_id?: string | null;
            /** Timezone */
            timezone: string;
            /**
             * Warnings
             * @default []
             */
            warnings: components["schemas"]["RecordedWorkWarning"][];
        };
        /** RecordedWorkNoteUpdate */
        RecordedWorkNoteUpdate: {
            /** Expected Revision */
            expected_revision: number;
            /** Notes */
            notes: string;
        };
        /** RecordedWorkPreview */
        RecordedWorkPreview: {
            /** Consent Token */
            consent_token: string;
            /** Duplicate Warning */
            duplicate_warning: boolean;
            /**
             * End Time
             * Format: date-time
             */
            end_time: string;
            /** Existing Work */
            existing_work: components["schemas"]["AgendaRecordedWorkRead"][];
            /** Plan */
            plan: components["schemas"]["ScheduledSessionRead"] | components["schemas"]["AgendaProjectedPlanRead"] | null;
            /**
             * Start Time
             * Format: date-time
             */
            start_time: string;
        };
        /** RecordedWorkProgress */
        RecordedWorkProgress: {
            /** Cohort */
            cohort: string;
            current?: components["schemas"]["PlanProgress"];
            elapsed_recorded_time: components["schemas"]["AnalyticsQueryResponse"];
            /**
             * Measurement At
             * Format: date-time
             */
            measurement_at: string;
            original?: components["schemas"]["PlanProgress"];
            recorded_task_time: components["schemas"]["AnalyticsQueryResponse"];
            tasks: components["schemas"]["AnalyticsQueryResponse"];
            unassigned_recorded_time: components["schemas"]["AnalyticsQueryResponse"];
        };
        /** RecordedWorkWarning */
        RecordedWorkWarning: {
            /**
             * Code
             * @default same_task_overlap
             * @constant
             */
            code: "same_task_overlap";
            /** Overlap Seconds */
            overlap_seconds: number;
            /** Record Ids */
            record_ids: string[];
        };
        /** Repeat */
        Repeat: {
            /** Count */
            count?: number | null;
            /**
             * Frequency
             * @enum {string}
             */
            frequency: "daily" | "weekly" | "monthly" | "yearly";
            /** Until */
            until?: string | null;
        };
        /** ReportingContextEdit */
        ReportingContextEdit: {
            /** Expected Revision */
            expected_revision: number;
            /** First Day Of Week */
            first_day_of_week: number;
            /** Operation Id */
            operation_id: string;
        };
        /** SavedCommitRequest */
        SavedCommitRequest: {
            /** Operation Id */
            operation_id: string;
            preview: components["schemas"]["SavedCorrectionEnvelope"];
        };
        /** SavedCorrectionEnvelope */
        SavedCorrectionEnvelope: {
            /**
             * Action
             * @enum {string}
             */
            action: "step_start" | "set_start" | "exclude";
            /** Cutoff */
            cutoff: string;
            /** Dependency Digest */
            dependency_digest: string;
            /** Plan */
            plan: components["schemas"]["CorrectionEnvelope"] | components["schemas"]["DatedCorrectionEnvelope"] | components["schemas"]["ExclusionEnvelope"];
            request: components["schemas"]["CorrectionPreviewRequest"];
            /** Resource */
            resource: string;
            /** Schema Version */
            schema_version: number;
            /** Signature */
            signature: string;
            /** Timer State */
            timer_state: ("running" | "paused" | "stopped") | null;
            /** Warnings */
            warnings: string[];
        };
        /** SavedPreviewRequest */
        SavedPreviewRequest: {
            /** Change */
            change: components["schemas"]["CorrectionStartStep"] | components["schemas"]["CorrectionSetStart"] | components["schemas"]["CorrectionExclude"];
            target: components["schemas"]["CorrectionSavedTarget"];
        };
        /** ScheduledOccurrenceUpdate */
        ScheduledOccurrenceUpdate: {
            /**
             * End Time
             * Format: date-time
             */
            end_time: string;
            /** Expected Projection Revision */
            expected_projection_revision: string;
            /**
             * Start Time
             * Format: date-time
             */
            start_time: string;
        };
        /** ScheduledSessionCreate */
        ScheduledSessionCreate: {
            /**
             * End Time
             * Format: date-time
             */
            end_time: string;
            /** Notes */
            notes?: string | null;
            /**
             * Start Time
             * Format: date-time
             */
            start_time: string;
            /**
             * Tags
             * @default
             */
            tags: string;
            /** Task Id */
            task_id?: string | null;
            /** Title */
            title?: string | null;
        };
        /** ScheduledSessionExtension */
        ScheduledSessionExtension: {
            /**
             * End Time
             * Format: date-time
             */
            end_time: string;
            /** Expected Projection Revision */
            expected_projection_revision?: string | null;
            /** Expected Revision */
            expected_revision?: number | null;
            /** Operation Id */
            operation_id: string;
        };
        /** ScheduledSessionInfo */
        ScheduledSessionInfo: {
            /** Duration Seconds */
            duration_seconds: number | null;
            /** End Time */
            end_time: string | null;
            /** Id */
            id: string;
            /**
             * Kind
             * @default legacy_uncertain
             * @enum {string}
             */
            kind: "legacy_uncertain" | "scheduled_session";
            /** Notes */
            notes: string | null;
            /**
             * Start Time
             * Format: date-time
             */
            start_time: string;
            /** Tags */
            tags: string;
        };
        /** ScheduledSessionRead */
        ScheduledSessionRead: {
            /** Duration Seconds */
            duration_seconds: number;
            /**
             * End Time
             * Format: date-time
             */
            end_time: string;
            /** Id */
            id: string;
            /**
             * Is Virtual
             * @default false
             * @constant
             */
            is_virtual: false;
            /**
             * Kind
             * @default scheduled_session
             * @constant
             */
            kind: "scheduled_session";
            /** Notes */
            notes?: string | null;
            /** Occurrence Start */
            occurrence_start?: string | null;
            /**
             * Original End
             * Format: date-time
             */
            original_end: string;
            /**
             * Original Start
             * Format: date-time
             */
            original_start: string;
            /** Revision */
            revision: number;
            /** Series Task Id */
            series_task_id?: string | null;
            /**
             * Start Time
             * Format: date-time
             */
            start_time: string;
            /**
             * Tags
             * @default
             */
            tags: string;
            /** Task Id */
            task_id?: string | null;
            /** Title */
            title?: string | null;
        };
        /** ScheduledSessionUpdate */
        ScheduledSessionUpdate: {
            /**
             * End Time
             * Format: date-time
             */
            end_time: string;
            /** Expected Revision */
            expected_revision: number;
            /** Notes */
            notes?: string | null;
            /**
             * Start Time
             * Format: date-time
             */
            start_time: string;
            /** Task Id */
            task_id?: string | null;
            /** Title */
            title?: string | null;
        };
        /** SessionUpdate */
        SessionUpdate: {
            /** End Time */
            end_time?: string | null;
            /** Notes */
            notes?: string | null;
            /** Review Skipped */
            review_skipped?: boolean | null;
            /** Start Time */
            start_time?: string | null;
            /** Tags */
            tags?: string | null;
            /** Task Id */
            task_id?: string | null;
        };
        /**
         * SortKey
         * @enum {string}
         */
        SortKey: "value_desc" | "value_asc" | "dimension_asc" | "dimension_desc";
        /** SourceCapabilities */
        SourceCapabilities: {
            /** Dimensions */
            dimensions: components["schemas"]["CapabilityDimension"][];
            /** Filter Fields */
            filter_fields: components["schemas"]["CapabilityFilterField"][];
            /** Measures */
            measures: components["schemas"]["CapabilityMeasure"][];
            source: components["schemas"]["QuerySource"];
        };
        /** SqlQueryResponse */
        SqlQueryResponse: {
            /** Columns */
            columns: string[];
            /** Elapsed Ms */
            elapsed_ms: number;
            /** Row Count */
            row_count: number;
            /** Rows */
            rows: unknown[][];
            /** Truncated */
            truncated: boolean;
            /**
             * Warnings
             * @default []
             */
            warnings: string[];
        };
        /** SqlSchemaColumn */
        SqlSchemaColumn: {
            /** Name */
            name: string;
            /** Type */
            type: string;
        };
        /** SqlSchemaResponse */
        SqlSchemaResponse: {
            /** Tables */
            tables: components["schemas"]["SqlSchemaTable"][];
        };
        /** SqlSchemaTable */
        SqlSchemaTable: {
            /** Columns */
            columns: components["schemas"]["SqlSchemaColumn"][];
            /** Name */
            name: string;
        };
        /**
         * SqlWidgetQuery
         * @description A SQL-mode widget's saved definition. See `core/sql_guard.py` for the sandbox.
         */
        SqlWidgetQuery: {
            /** @default table */
            chart: components["schemas"]["ChartType"];
            /** Label Column */
            label_column?: string | null;
            /**
             * Limit
             * @default 200
             */
            limit: number;
            /** Sql */
            sql: string;
            /** Value Column */
            value_column?: string | null;
        };
        /** SqlWidgetSpec */
        SqlWidgetSpec: {
            /**
             * @description discriminator enum property added by openapi-typescript
             * @enum {string}
             */
            mode: "sql";
            sql: components["schemas"]["SqlWidgetQuery"];
        };
        /** StartTimer */
        StartTimer: {
            /** Expected Plan Revision */
            expected_plan_revision?: number | null;
            /** Expected Projection Revision */
            expected_projection_revision?: string | null;
            /**
             * Mode
             * @default flowtime
             */
            mode: string;
            /**
             * Notes
             * @default
             */
            notes: string;
            /** Operation Id */
            operation_id: string;
            /**
             * Pause When Idle
             * @default true
             */
            pause_when_idle: boolean;
            /** Scheduled Session Id */
            scheduled_session_id?: string | null;
            /**
             * Tags
             * @default
             */
            tags: string;
            /** Target Minutes */
            target_minutes?: number | null;
            /** Task Id */
            task_id?: string | null;
        };
        /** StatisticsEstimationEvidence */
        StatisticsEstimationEvidence: {
            /** Actual */
            actual: number;
            /** Estimate */
            estimate: number;
            task: components["schemas"]["StatisticsEvidenceTask"];
        };
        /** StatisticsEvidenceTask */
        StatisticsEvidenceTask: {
            /** Id */
            id: string;
            /** Status */
            status: string;
            /** Title */
            title: string;
        };
        /** StatisticsInspectionRequest */
        StatisticsInspectionRequest: {
            /**
             * Kind
             * @enum {string}
             */
            kind: "tag" | "day" | "estimation";
            /** Timezone */
            timezone: string;
            /** Value */
            value: string;
        };
        /** StatisticsInspectionResponse */
        StatisticsInspectionResponse: {
            /**
             * Kind
             * @enum {string}
             */
            kind: "tag" | "day" | "estimation";
            /** Range End Utc */
            range_end_utc?: string | null;
            /** Range Start Utc */
            range_start_utc?: string | null;
            /** Sessions */
            sessions?: components["schemas"]["StatisticsSessionEvidence"][];
            /** Tasks */
            tasks?: components["schemas"]["StatisticsEstimationEvidence"][];
            /** Timezone */
            timezone: string;
            /** Total Hours */
            total_hours?: number | null;
            /** Value */
            value: string;
        };
        /** StatisticsSessionEvidence */
        StatisticsSessionEvidence: {
            /** Duration Seconds */
            duration_seconds: number | null;
            /** End Time */
            end_time: string | null;
            /** Id */
            id: string;
            /** Kind */
            kind: string;
            /** Notes */
            notes: string | null;
            /**
             * Start Time
             * Format: date-time
             */
            start_time: string;
            /** Tags */
            tags: string;
            task: components["schemas"]["StatisticsEvidenceTask"] | null;
            /** Task Id */
            task_id: string | null;
        };
        /** StopCommitRequest */
        StopCommitRequest: {
            /** Consent Token */
            consent_token: string;
            /** Expected Plan Revision */
            expected_plan_revision?: number | null;
            /** Expected Revision */
            expected_revision: number;
            /** Operation Id */
            operation_id: string;
            /**
             * Policy
             * @enum {string}
             */
            policy: "actual" | "continue" | "fit" | "split" | "scheduled";
            /** Review Id */
            review_id: string;
            /** Scheduled Session Id */
            scheduled_session_id?: string | null;
        };
        /** StopPreviewRequest */
        StopPreviewRequest: {
            /** Expected Plan Revision */
            expected_plan_revision?: number | null;
            /** Expected Revision */
            expected_revision: number;
            /** Review Id */
            review_id: string;
            /** Scheduled Session Id */
            scheduled_session_id?: string | null;
        };
        /** StopReviewRequest */
        StopReviewRequest: {
            /** Expected Revision */
            expected_revision: number;
            /** Operation Id */
            operation_id: string;
        };
        /** StructuredQueryExport */
        StructuredQueryExport: {
            baseline?: components["schemas"]["AnalyticsQueryResponse"] | null;
            context: components["schemas"]["QueryContextRequest"];
            query: components["schemas"]["AnalyticsQuery"];
            result: components["schemas"]["AnalyticsQueryResponse"];
            /** Row Limit */
            row_limit: number;
        };
        /** StructuredWidgetSpec */
        StructuredWidgetSpec: {
            /**
             * @description discriminator enum property added by openapi-typescript
             * @enum {string}
             */
            mode: "structured";
            query: components["schemas"]["AnalyticsQuery"];
        };
        /**
         * TagAttribution
         * @enum {string}
         */
        TagAttribution: "fan_out" | "split_evenly";
        /** Task */
        Task: {
            /** Assigned Date */
            assigned_date?: string | null;
            /**
             * Attachments
             * @default
             */
            attachments: string | null;
            /**
             * Category
             * @default work
             */
            category: string;
            /**
             * Color
             * @default auto
             */
            color: string;
            /**
             * Created At
             * Format: date-time
             */
            created_at?: string;
            /** Description */
            description?: string | null;
            /** Due Date */
            due_date?: string | null;
            /**
             * Estimated Minutes
             * @default 15
             */
            estimated_minutes: number | null;
            /** Id */
            id?: string;
            /**
             * Is Recurring
             * @default false
             */
            is_recurring: boolean;
            /** Parent Id */
            parent_id?: string | null;
            /**
             * Priority
             * @default -
             */
            priority: string;
            /** Recurrence Dtstart */
            recurrence_dtstart?: string | null;
            /** Recurrence Duration Minutes */
            recurrence_duration_minutes?: number | null;
            /** Recurrence Rrule */
            recurrence_rrule?: string | null;
            /** Recurrence Rule */
            recurrence_rule?: string | null;
            /** Recurrence Timezone */
            recurrence_timezone?: string | null;
            /**
             * Requires Session Review
             * @default true
             */
            requires_session_review: boolean;
            /**
             * Status
             * @default To Do
             */
            status: string;
            /** Status Id */
            status_id?: string | null;
            /**
             * Tags
             * @default
             */
            tags: string;
            /** Title */
            title: string;
        };
        /** TaskCreate */
        TaskCreate: {
            /** Assigned Date */
            assigned_date?: string | null;
            /**
             * Attachments
             * @default
             */
            attachments: string | null;
            /**
             * Category
             * @default work
             */
            category: string;
            /**
             * Color
             * @default auto
             */
            color: string;
            /** Created At */
            created_at?: string | null;
            /** Description */
            description?: string | null;
            /** Due Date */
            due_date?: string | null;
            /**
             * Estimated Minutes
             * @default 15
             */
            estimated_minutes: number | null;
            /**
             * Is Recurring
             * @default false
             */
            is_recurring: boolean;
            /** Parent Id */
            parent_id?: string | null;
            /**
             * Priority
             * @default -
             */
            priority: string;
            /** Recurrence Dtstart */
            recurrence_dtstart?: string | null;
            /** Recurrence Duration Minutes */
            recurrence_duration_minutes?: number | null;
            /** Recurrence Rrule */
            recurrence_rrule?: string | null;
            /** Recurrence Rule */
            recurrence_rule?: string | null;
            /** Recurrence Timezone */
            recurrence_timezone?: string | null;
            /**
             * Requires Session Review
             * @default true
             */
            requires_session_review: boolean;
            /**
             * Status
             * @default To Do
             */
            status: string;
            /** Status Id */
            status_id?: string | null;
            /**
             * Tags
             * @default
             */
            tags: string;
            /** Title */
            title: string;
        };
        /** TaskLauncherRead */
        TaskLauncherRead: {
            /** Measurement At */
            measurement_at: string;
            /** Suggestions */
            suggestions: components["schemas"]["TaskLauncherSuggestionRead"][];
            /** Timezone */
            timezone: string;
            /** Warnings */
            warnings: string[];
        };
        /** TaskLauncherSuggestionRead */
        TaskLauncherSuggestionRead: {
            /** Completed */
            completed: boolean;
            /** Id */
            id: string;
            /**
             * Match Kind
             * @enum {string}
             */
            match_kind: "exact" | "prefix" | "contains" | "fuzzy" | "default";
            /** Parent Title */
            parent_title: string | null;
            /** Priority */
            priority: string | null;
            /** Recorded Hours */
            recorded_hours: number;
            /** Scheduled Start */
            scheduled_start: string | null;
            /** Scheduled State */
            scheduled_state: ("now" | "soon") | null;
            /** Title */
            title: string;
        };
        /**
         * TaskReadResponse
         * @description Read shape for a task, including derived display-only values.
         *
         *     `next_occurrence_date` is computed from the RRULE for recurring tasks (owner decision Q1:
         *     the Target Day badge follows the next projected occurrence). It is never stored, and
         *     `assigned_date` now always reports the real DB column -- the old implementation overwrote
         *     `assigned_date` in memory, so the API reported a value the database did not hold.
         */
        TaskReadResponse: {
            /** Assigned Date */
            assigned_date?: string | null;
            /** Attachments */
            attachments?: string | null;
            /** Category */
            category: string;
            /** Color */
            color: string;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Description */
            description?: string | null;
            /** Due Date */
            due_date?: string | null;
            /** Estimated Minutes */
            estimated_minutes?: number | null;
            /** Id */
            id: string;
            /** Is Recurring */
            is_recurring: boolean;
            /** Next Occurrence Date */
            next_occurrence_date?: string | null;
            /** Parent Id */
            parent_id?: string | null;
            /** Priority */
            priority: string;
            /** Recurrence Dtstart */
            recurrence_dtstart?: string | null;
            /** Recurrence Duration Minutes */
            recurrence_duration_minutes?: number | null;
            /** Recurrence Rrule */
            recurrence_rrule?: string | null;
            /** Recurrence Rule */
            recurrence_rule?: string | null;
            /** Recurrence Timezone */
            recurrence_timezone?: string | null;
            /** Requires Session Review */
            requires_session_review: boolean;
            /** Status */
            status: string;
            /** Status Id */
            status_id?: string | null;
            /** Tags */
            tags: string;
            /** Title */
            title: string;
        };
        /** TaskReview */
        TaskReview: {
            /** Blockers */
            blockers?: string | null;
            /**
             * Created At
             * Format: date-time
             */
            created_at?: string;
            /**
             * Difficulty
             * @default 3
             */
            difficulty: number;
            /** Id */
            id?: string;
            /** Key Takeaways */
            key_takeaways?: string | null;
            /** Task Id */
            task_id: string;
            /** What Went Well */
            what_went_well?: string | null;
        };
        /** TaskReviewCreate */
        TaskReviewCreate: {
            /**
             * Blockers
             * @default
             */
            blockers: string | null;
            /**
             * Difficulty
             * @default 3
             */
            difficulty: number | null;
            /**
             * Key Takeaways
             * @default
             */
            key_takeaways: string | null;
            /** Task Id */
            task_id: string;
            /**
             * What Went Well
             * @default
             */
            what_went_well: string | null;
        };
        /** TaskStatus */
        TaskStatus: {
            /**
             * Color
             * @default #7c3aed
             */
            color: string;
            /**
             * Created At
             * Format: date-time
             */
            created_at?: string;
            /** Id */
            id?: string;
            /**
             * Is Completed
             * @default false
             */
            is_completed: boolean;
            /**
             * Is Hide By Default
             * @default false
             */
            is_hide_by_default: boolean;
            /**
             * Is Scheduled Trigger
             * @default false
             */
            is_scheduled_trigger: boolean;
            /** Name */
            name: string;
            /**
             * Position
             * @default 0
             */
            position: number;
        };
        /** TaskStatusCreate */
        TaskStatusCreate: {
            /**
             * Color
             * @default #7c3aed
             */
            color: string;
            /**
             * Is Completed
             * @default false
             */
            is_completed: boolean;
            /**
             * Is Hide By Default
             * @default false
             */
            is_hide_by_default: boolean;
            /**
             * Is Scheduled Trigger
             * @default false
             */
            is_scheduled_trigger: boolean;
            /** Name */
            name: string;
            /**
             * Position
             * @default 0
             */
            position: number;
        };
        /** TaskStatusUpdate */
        TaskStatusUpdate: {
            /** Color */
            color?: string | null;
            /** Is Completed */
            is_completed?: boolean | null;
            /** Is Hide By Default */
            is_hide_by_default?: boolean | null;
            /** Is Scheduled Trigger */
            is_scheduled_trigger?: boolean | null;
            /** Name */
            name?: string | null;
            /** Position */
            position?: number | null;
        };
        /** TaskUpdate */
        TaskUpdate: {
            /** Assigned Date */
            assigned_date?: string | null;
            /**
             * Attachments
             * @default
             */
            attachments: string | null;
            /** Category */
            category?: string | null;
            /** Color */
            color?: string | null;
            /** Created At */
            created_at?: string | null;
            /** Description */
            description?: string | null;
            /** Due Date */
            due_date?: string | null;
            /** Estimated Minutes */
            estimated_minutes?: number | null;
            /** Is Recurring */
            is_recurring?: boolean | null;
            /** Parent Id */
            parent_id?: string | null;
            /** Priority */
            priority?: string | null;
            /** Recurrence Dtstart */
            recurrence_dtstart?: string | null;
            /** Recurrence Duration Minutes */
            recurrence_duration_minutes?: number | null;
            /** Recurrence Rrule */
            recurrence_rrule?: string | null;
            /** Recurrence Rule */
            recurrence_rule?: string | null;
            /** Recurrence Timezone */
            recurrence_timezone?: string | null;
            /** Requires Session Review */
            requires_session_review?: boolean | null;
            /** Status */
            status?: string | null;
            /** Status Id */
            status_id?: string | null;
            /** Tags */
            tags?: string | null;
            /** Title */
            title?: string | null;
        };
        /** TaskWithPolicyResponse */
        TaskWithPolicyResponse: {
            /** Assigned Date */
            assigned_date?: string | null;
            /** Attachments */
            attachments?: string | null;
            /** Category */
            category: string;
            /** Color */
            color: string;
            completion_policy?: components["schemas"]["CompletionPolicyPrompt"] | null;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Description */
            description?: string | null;
            /** Due Date */
            due_date?: string | null;
            /** Estimated Minutes */
            estimated_minutes?: number | null;
            /** Id */
            id: string;
            /** Is Recurring */
            is_recurring: boolean;
            /** Next Occurrence Date */
            next_occurrence_date?: string | null;
            /** Parent Id */
            parent_id?: string | null;
            /** Priority */
            priority: string;
            /** Recurrence Dtstart */
            recurrence_dtstart?: string | null;
            /** Recurrence Duration Minutes */
            recurrence_duration_minutes?: number | null;
            /** Recurrence Rrule */
            recurrence_rrule?: string | null;
            /** Recurrence Rule */
            recurrence_rule?: string | null;
            /** Recurrence Timezone */
            recurrence_timezone?: string | null;
            /** Requires Session Review */
            requires_session_review: boolean;
            /** Status */
            status: string;
            /** Status Id */
            status_id?: string | null;
            /** Tags */
            tags: string;
            /** Title */
            title: string;
        };
        /** TimerMutation */
        TimerMutation: {
            /** Decision */
            decision?: string | null;
            /** Expected Note Segment Id */
            expected_note_segment_id?: string | null;
            /** Expected Revision */
            expected_revision?: number | null;
            /** Gap Id */
            gap_id?: string | null;
            /**
             * New Notes
             * @default
             */
            new_notes: string;
            /**
             * New Tags
             * @default
             */
            new_tags: string;
            /** Operation Id */
            operation_id: string;
            /** Pause When Idle */
            pause_when_idle?: boolean | null;
        };
        /** TimerNotificationListRead */
        TimerNotificationListRead: {
            /** Notices */
            notices: components["schemas"]["TimerNotificationRead"][];
        };
        /** TimerNotificationRead */
        TimerNotificationRead: {
            /** Acknowledged */
            acknowledged: boolean;
            /** Channel */
            channel: string | null;
            /** Due At */
            due_at: string;
            /** Generation */
            generation: number;
            /** Id */
            id: string;
            /** Kind */
            kind: string;
            /** Status */
            status: string;
            /** Timer Id */
            timer_id: string;
        };
        /** ValidationError */
        ValidationError: {
            /** Context */
            ctx?: Record<string, never>;
            /** Input */
            input?: unknown;
            /** Location */
            loc: (string | number)[];
            /** Message */
            msg: string;
            /** Error Type */
            type: string;
        };
        /** WidgetCreate */
        WidgetCreate: {
            /** Spec */
            spec: components["schemas"]["StructuredWidgetSpec"] | components["schemas"]["SqlWidgetSpec"];
            /** Title */
            title: string;
            /**
             * Width
             * @default half
             * @enum {string}
             */
            width: "half" | "full";
        };
        /** WidgetRead */
        WidgetRead: {
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Dashboard Id */
            dashboard_id: string;
            /** Id */
            id: string;
            /** Position */
            position: number;
            /** Seed Key */
            seed_key?: string | null;
            /** Spec */
            spec?: (components["schemas"]["StructuredWidgetSpec"] | components["schemas"]["SqlWidgetSpec"]) | null;
            /** Title */
            title: string;
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
            /**
             * Width
             * @enum {string}
             */
            width: "half" | "full";
        };
        /** WidgetReorderRequest */
        WidgetReorderRequest: {
            /** Widget Ids */
            widget_ids: string[];
        };
        /** WidgetUpdate */
        WidgetUpdate: {
            /** Spec */
            spec?: (components["schemas"]["StructuredWidgetSpec"] | components["schemas"]["SqlWidgetSpec"]) | null;
            /** Title */
            title?: string | null;
            /** Width */
            width?: ("half" | "full") | null;
        };
        /** WorkAssociationCommit */
        WorkAssociationCommit: {
            /** Operation Id */
            operation_id: string;
            preview: components["schemas"]["WorkAssociationPreview"];
        };
        /** WorkAssociationPreview */
        WorkAssociationPreview: {
            /** Before */
            before: {
                [key: string]: unknown;
            };
            /** Plans */
            plans: {
                [key: string]: unknown;
            }[];
            request: components["schemas"]["WorkAssociationRequest"];
            /** Resource */
            resource: string;
            /** Signature */
            signature: string;
        };
        /** WorkAssociationRequest */
        WorkAssociationRequest: {
            /** Expected Plan Revision */
            expected_plan_revision?: number | null;
            /** Expected Revision */
            expected_revision: number;
            /** Scheduled Session Id */
            scheduled_session_id: string | null;
        };
        /** WorkspaceCapabilities */
        WorkspaceCapabilities: {
            /**
             * Assistant
             * @default false
             * @constant
             */
            assistant: false;
            /**
             * Daemon
             * @default false
             * @constant
             */
            daemon: false;
            /**
             * Google
             * @default false
             * @constant
             */
            google: false;
            /**
             * Preferences
             * @default true
             * @constant
             */
            preferences: true;
            /**
             * Sql
             * @default false
             * @constant
             */
            sql: false;
        };
        /** WorkspacePreferences */
        WorkspacePreferences: {
            /**
             * Appearance
             * @enum {string}
             */
            appearance: "light" | "dark";
            /** Autoscrollnow */
            autoScrollNow: boolean;
            /**
             * Calendardensity
             * @enum {integer}
             */
            calendarDensity: 56 | 72 | 88;
            /**
             * Defaultview
             * @enum {string}
             */
            defaultView: "auto" | "timeGridDay" | "timeGridThreeDay" | "timeGridWeek" | "dayGridMonth";
            /**
             * Firstdayofweek
             * @enum {integer}
             */
            firstDayOfWeek: 0 | 1;
            /**
             * Lighttheme
             * @enum {string}
             */
            lightTheme: "refined" | "stone" | "porcelain";
            /** Reportingtimezone */
            reportingTimezone: string;
            /**
             * Slotduration
             * @enum {unknown}
             */
            slotDuration: "auto" | 15 | 30 | 45 | 60;
            /**
             * Theme
             * @enum {string}
             */
            theme: "midnight" | "nord" | "dracula" | "cyberpunk" | "monokai";
        };
        /** WorkspacePreferencesRead */
        WorkspacePreferencesRead: {
            preferences: components["schemas"]["WorkspacePreferences"];
            /** Revision */
            revision: number;
        };
    };
    responses: never;
    parameters: never;
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    list_agenda_agenda_get: {
        parameters: {
            query: {
                start: string;
                end: string;
                legacy_cohort?: "overlap" | "start";
                include_task_titles?: boolean;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AgendaRead"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_legacy_agenda_entry_agenda_legacy__session_id__get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                session_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AgendaLegacyRead"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_agenda_occurrence_agenda_occurrences__occurrence_id__get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                occurrence_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ScheduledSessionRead"] | components["schemas"]["AgendaProjectedPlanRead"] | components["schemas"]["AgendaLegacyRead"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_events_all_day_events_get: {
        parameters: {
            query: {
                start: string;
                end: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["EventOccurrence"][];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    create_event_all_day_events_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["EventInput"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["EventOccurrence"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    change_event_all_day_events__occurrence_id__change_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                occurrence_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["EventChange"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ChangeResult"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_analytics_capabilities_analytics_capabilities_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["QueryCapabilitiesResponse"];
                };
            };
        };
    };
    read_statistics_inspection_analytics_inspection_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["StatisticsInspectionRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["StatisticsInspectionResponse"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    run_analytics_query_analytics_query_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AnalyticsQueryRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AnalyticsQueryResponse"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    export_structured_query_analytics_query_export_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AnalyticsQueryRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["StructuredQueryExport"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    run_analytics_sql_analytics_sql_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SqlWidgetQuery"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SqlQueryResponse"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_analytics_sql_schema_analytics_sql_schema_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SqlSchemaResponse"];
                };
            };
        };
    };
    export_agenda_briefing_api_agenda_export_get: {
        parameters: {
            query?: {
                /** @description Export mode: 'sessions', 'tasks_short', 'tasks_full', 'habits', 'all', 'all_date_range' */
                mode?: string;
                /** @description Optional YYYY-MM-DD start filter */
                start_date?: string | null;
                /** @description Optional YYYY-MM-DD end filter */
                end_date?: string | null;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    "Content-Disposition"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "text/markdown": string;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_conversations_api_ai_conversations_get: {
        parameters: {
            query?: {
                include_archived?: boolean;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIConversationResponse"][];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    create_conversation_api_ai_conversations_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AIConversationCreateRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIConversationResponse"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_conversation_api_ai_conversations__conversation_id__get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                conversation_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIConversationDetailResponse"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    delete_conversation_api_ai_conversations__conversation_id__delete: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                conversation_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    update_conversation_api_ai_conversations__conversation_id__patch: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                conversation_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AIConversationUpdateRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIConversationResponse"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    post_message_api_ai_conversations__conversation_id__messages_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                conversation_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AIChatMessageRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_draft_batches_api_ai_drafts_batches_get: {
        parameters: {
            query?: {
                status?: string | null;
                limit?: number;
                offset?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIDraftBatchResponse"][];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_draft_batch_api_ai_drafts_batches__batch_id__get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                batch_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIDraftBatchDetailResponse"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    accept_draft_batch_api_ai_drafts_batches__batch_id__accept_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                batch_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AIDraftBatchItemsRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIApplyResult"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    reapply_draft_batch_api_ai_drafts_batches__batch_id__reapply_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                batch_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AIDraftBatchItemsRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIApplyResult"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    reject_draft_batch_api_ai_drafts_batches__batch_id__reject_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                batch_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AIDraftBatchRejectRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIDraftBatchActionResult"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    undo_draft_batch_api_ai_drafts_batches__batch_id__undo_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                batch_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AIDraftBatchItemsRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIDraftBatchActionResult"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_drafts_overlay_api_ai_drafts_overlay_get: {
        parameters: {
            query: {
                start: string;
                end: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIDraftOverlayItemResponse"][];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_current_weekly_review_api_ai_insights_weekly_review_current_get: {
        parameters: {
            query?: {
                firstDayOfWeek?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_instruction_proposal_api_ai_instruction_proposals__proposal_id__get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                proposal_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIInstructionProposalResponse"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    accept_instruction_proposal_api_ai_instruction_proposals__proposal_id__accept_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                proposal_id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["AIInstructionProposalAcceptRequest"] | null;
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIInstructionProposalActionResponse"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    reject_instruction_proposal_api_ai_instruction_proposals__proposal_id__reject_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                proposal_id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["AIInstructionProposalRejectRequest"] | null;
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIInstructionProposalActionResponse"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_providers_api_ai_providers_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIProviderConfigResponse"][];
                };
            };
        };
    };
    create_provider_api_ai_providers_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AIProviderCreateRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIProviderConfigResponse"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_provider_catalog_api_ai_providers_catalog_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
        };
    };
    test_provider_api_ai_providers_test_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AIProviderTestRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIProviderTestResult"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    update_provider_api_ai_providers__config_id__put: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                config_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AIProviderUpdateRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIProviderConfigResponse"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    delete_provider_api_ai_providers__config_id__delete: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                config_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    activate_provider_api_ai_providers__config_id__activate_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                config_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIProviderConfigResponse"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_provider_models_api_ai_providers__config_id__models_get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                config_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_settings_api_ai_settings_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AISettingsResponse"];
                };
            };
        };
    };
    update_settings_api_ai_settings_put: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AISettingsUpdateRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AISettingsResponse"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_status_api_ai_status_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIStatusResponse"];
                };
            };
        };
    };
    list_dashboards_api_dashboards_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    "X-TimeTrace-Can-Add-Starters"?: boolean;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DashboardRead"][];
                };
            };
        };
    };
    create_dashboard_api_dashboards_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["DashboardCreate"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DashboardDetailRead"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    reorder_dashboards_api_dashboards_reorder_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["DashboardReorderRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DashboardRead"][];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    install_starters_api_dashboards_starters_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["DashboardStarterRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DashboardListResponse"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_dashboard_api_dashboards__dashboard_id__get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                dashboard_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DashboardDetailRead"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    update_dashboard_api_dashboards__dashboard_id__put: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                dashboard_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["DashboardUpdate"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DashboardDetailRead"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    delete_dashboard_api_dashboards__dashboard_id__delete: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                dashboard_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    reset_dashboard_api_dashboards__dashboard_id__reset_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                dashboard_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DashboardDetailRead"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    create_widget_api_dashboards__dashboard_id__widgets_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                dashboard_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["WidgetCreate"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WidgetRead"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    reorder_widgets_api_dashboards__dashboard_id__widgets_reorder_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                dashboard_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["WidgetReorderRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WidgetRead"][];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    update_widget_api_dashboards__dashboard_id__widgets__widget_id__put: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                dashboard_id: string;
                widget_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["WidgetUpdate"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WidgetRead"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    delete_widget_api_dashboards__dashboard_id__widgets__widget_id__delete: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                dashboard_id: string;
                widget_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    create_or_update_task_review_api_task_reviews_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["TaskReviewCreate"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TaskReview"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_tasks_api_tasks_get: {
        parameters: {
            query?: {
                status?: string | null;
                category?: string | null;
                assigned_date?: string | null;
                due_before?: string | null;
                sort?: string | null;
                title_contains?: string | null;
                tag_contains?: string | null;
                limit?: number | null;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TaskReadResponse"][];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    create_task_api_tasks_post: {
        parameters: {
            query?: never;
            header?: {
                /** @description Hosted task workspace snapshot precondition; unused by the local daemon. */
                "if-match"?: string | null;
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["TaskCreate"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Task"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    delete_completed_tasks_api_tasks_completed_delete: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
        };
    };
    task_launcher_api_tasks_launcher_get: {
        parameters: {
            query?: {
                q?: string;
                limit?: number;
                include_completed?: boolean;
                timezone?: string | null;
                tag_contains?: string;
                view?: "suggested" | "priority";
                priority?: "all" | "high" | "medium" | "low" | "none";
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TaskLauncherRead"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_task_statuses_api_tasks_statuses_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TaskStatus"][];
                };
            };
        };
    };
    create_task_status_api_tasks_statuses_post: {
        parameters: {
            query?: never;
            header?: {
                /** @description Hosted task workspace snapshot precondition; unused by the local daemon. */
                "if-match"?: string | null;
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["TaskStatusCreate"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TaskStatus"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    update_task_status_api_tasks_statuses__status_id__put: {
        parameters: {
            query?: never;
            header?: {
                /** @description Hosted task workspace snapshot precondition; unused by the local daemon. */
                "if-match"?: string | null;
            };
            path: {
                status_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["TaskStatusUpdate"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TaskStatus"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    delete_task_status_api_tasks_statuses__status_id__delete: {
        parameters: {
            query?: never;
            header?: {
                /** @description Hosted task workspace snapshot precondition; unused by the local daemon. */
                "if-match"?: string | null;
            };
            path: {
                status_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_task_by_id_api_tasks__task_id__get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                task_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Task"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    update_task_api_tasks__task_id__put: {
        parameters: {
            query?: never;
            header?: {
                /** @description Hosted task workspace snapshot precondition; unused by the local daemon. */
                "if-match"?: string | null;
            };
            path: {
                task_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["TaskUpdate"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TaskWithPolicyResponse"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    delete_task_api_tasks__task_id__delete: {
        parameters: {
            query?: never;
            header?: {
                /** @description Hosted task workspace snapshot precondition; unused by the local daemon. */
                "if-match"?: string | null;
            };
            path: {
                task_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    clear_scheduled_sessions_api_tasks__task_id__clear_scheduled_sessions_post: {
        parameters: {
            query?: never;
            header?: {
                /** @description Hosted task workspace snapshot precondition; unused by the local daemon. */
                "if-match"?: string | null;
            };
            path: {
                task_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ClearScheduledSessionsRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ClearScheduledSessionsResponse"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_task_statistics_api_tasks__task_id__stats_get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                task_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_task_tree_api_tasks__task_id__tree_get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                task_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    workspace_capabilities_api_workspace_capabilities_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspaceCapabilities"];
                };
            };
        };
    };
    read_preferences_api_workspace_preferences_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspacePreferencesRead"];
                };
            };
        };
    };
    save_preferences_api_workspace_preferences_put: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["WorkspacePreferencesRead"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspacePreferencesRead"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    calendar_compatibility_rows_calendar_compatibility_rows_get: {
        parameters: {
            query: {
                start: string;
                end: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CalendarCompatibilityRow"][];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    reporting_context_goal_reporting_context_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
        };
    };
    change_reporting_context_goal_reporting_context_put: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ReportingContextEdit"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    read_goals_goals_get: {
        parameters: {
            query?: {
                period_start?: string | null;
                include_disabled?: boolean;
                context_revision?: number | null;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    create_goal_goals_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["GoalCreate"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    edit_goal_goals__goal_id__put: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                goal_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["GoalEdit"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    record_and_publish_google_calendar_record_and_publish_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RecordAndPublishCreate"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_habits_habits_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    }[];
                };
            };
        };
    };
    create_habit_habits_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["HabitCreate"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Habit"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    update_habit_habits__habit_id__put: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                habit_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["HabitUpdate"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Habit"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    delete_habit_habits__habit_id__delete: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                habit_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    log_habit_progress_habits__habit_id__log_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                habit_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["HabitLogRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_habit_stats_habits__habit_id__stats_get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                habit_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    toggle_idle_detection_idle_toggle_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["IdleToggleRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_operation_operations__operation_id__get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                operation_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_rating_definitions_rating_definitions_get: {
        parameters: {
            query?: {
                target_type?: string | null;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RatingDefinition"][];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    create_rating_definition_rating_definitions_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RatingDefinitionCreate"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RatingDefinition"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    update_rating_definition_rating_definitions__def_id__put: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                def_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RatingDefinitionUpdate"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RatingDefinition"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    delete_rating_definition_rating_definitions__def_id__delete: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                def_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_rating_entries_rating_entries_get: {
        parameters: {
            query: {
                target_type: string;
                target_id?: string | null;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    create_rating_entry_rating_entries_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RatingEntryCreate"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RatingEntry"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    delete_rating_entries_rating_entries_delete: {
        parameters: {
            query: {
                target_type: string;
                target_id: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    create_recorded_work_recorded_work_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RecordedWorkCreate"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RecordedWorkCreated"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    recorded_work_progress_recorded_work_progress_get: {
        parameters: {
            query: {
                start_date: string;
                end_date: string;
                plan_ids?: string[];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RecordedWorkProgress"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    preview_recorded_work_recorded_work_preview_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RecordedWorkCreate"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RecordedWorkPreview"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_recorded_work_recorded_work__work_id__get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                work_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AgendaRecordedWorkRead"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    delete_recorded_work_recorded_work__work_id__delete: {
        parameters: {
            query: {
                expected_revision: number;
            };
            header?: never;
            path: {
                work_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    association_commit_recorded_work__work_id__association_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                work_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["WorkAssociationCommit"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    association_preview_recorded_work__work_id__association_preview_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                work_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["WorkAssociationRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkAssociationPreview"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    saved_commit_recorded_work__work_id__correction_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                work_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SavedCommitRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    saved_preview_recorded_work__work_id__correction_preview_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                work_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SavedPreviewRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    update_work_note_recorded_work__work_id__note_patch: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                work_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RecordedWorkNoteUpdate"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AgendaRecordedWorkRead"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_day_history_overview_revision_day_history_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
        };
    };
    save_day_review_revision_day_review_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["DayReviewCreate"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DayReview"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_day_summary_revision_day_summary_get: {
        parameters: {
            query: {
                /** @description YYYY-MM-DD */
                date_str: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    create_scheduled_session_scheduled_sessions_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ScheduledSessionCreate"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ScheduledSessionRead"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_scheduled_session_scheduled_sessions__plan_id__get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                plan_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ScheduledSessionRead"] | components["schemas"]["AgendaProjectedPlanRead"] | components["schemas"]["AgendaProviderPlanRead"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    update_scheduled_session_scheduled_sessions__plan_id__put: {
        parameters: {
            query?: {
                scope?: "only_this" | "all_future";
            };
            header?: never;
            path: {
                plan_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ScheduledSessionUpdate"] | components["schemas"]["ScheduledOccurrenceUpdate"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ScheduledSessionRead"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    extend_scheduled_session_scheduled_sessions__plan_id__extend_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                plan_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ScheduledSessionExtension"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ScheduledSessionRead"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    apply_plan_removal_scheduled_sessions__plan_id__removal_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                plan_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PlanRemovalRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    preview_plan_removal_scheduled_sessions__plan_id__removal_preview_get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                plan_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_sessions_sessions_get: {
        parameters: {
            query?: {
                start?: string | null;
                end?: string | null;
                /** @description Include projected occurrences of recurring tasks */
                include_virtual?: boolean;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    }[];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_session_by_id_sessions__session_id__get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                session_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    update_session_sessions__session_id__put: {
        parameters: {
            query?: {
                /** @description 'only_this' or 'all_future' */
                scope?: "only_this" | "all_future";
            };
            header?: never;
            path: {
                session_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SessionUpdate"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["LegacySessionRead"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    delete_session_sessions__session_id__delete: {
        parameters: {
            query?: {
                /** @description Deletion scope: 'only_this', 'following', 'all' */
                scope?: "only_this" | "following" | "all";
            };
            header?: never;
            path: {
                session_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    focus_defaults_timer_focus_defaults_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
        };
    };
    set_focus_defaults_timer_focus_defaults_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["FocusDefaultsRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    focus_initialize_timer_focus_initialize_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["FocusInitializeRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    notifications_timer_notifications_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TimerNotificationListRead"];
                };
            };
        };
    };
    notification_capability_timer_notifications_capability_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
        };
    };
    notification_ack_timer_notifications__event_id__ack_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                event_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TimerNotificationRead"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_timers_timers_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ActiveTimerListRead"];
                };
            };
        };
    };
    start_timer_timers_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["StartTimer"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    correction_initialize_timers_correction_initialize_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CorrectionInitializeRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    correction_commit_timers__timer_id__correction_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                timer_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CorrectionCommitRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    correction_preview_timers__timer_id__correction_preview_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                timer_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CorrectionPreviewRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    discard_timer_timers__timer_id__discard_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                timer_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["DiscardTimerRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    focus_action_timers__timer_id__focus_action_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                timer_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["FocusActionRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    focus_settings_timers__timer_id__focus_settings_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                timer_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["FocusSettingsRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    stop_commit_timers__timer_id__stop_commit_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                timer_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["StopCommitRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    stop_preview_timers__timer_id__stop_preview_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                timer_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["StopPreviewRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    stop_review_timers__timer_id__stop_review_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                timer_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["StopReviewRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    mutate_timer_timers__timer_id___action__post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                timer_id: string;
                action: "pause" | "resume" | "stop" | "split" | "resolve" | "note" | "idle_preference";
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["TimerMutation"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    weekly_review_weekly_review_get: {
        parameters: {
            query?: {
                week_start?: string | null;
                timezone?: string | null;
                first_day_of_week?: number | null;
                context_revision?: number | null;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
}
