// Generated from the FastAPI daemon. Run npm run generate; do not edit.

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
         * ActiveTimerGapRead
         * @description Stable read fields; keep the shared workspace's existing payload intact.
         */
        ActiveTimerGapRead: {
            /** Decision */
            decision: string | null;
            /** Id */
            id: string;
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
            items: (components["schemas"]["ScheduledSessionRead"] | components["schemas"]["AgendaProjectedPlanRead"] | components["schemas"]["AgendaLegacyRead"] | components["schemas"]["AgendaRecordedWorkRead"])[];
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
        /** HTTPValidationError */
        HTTPValidationError: {
            /** Detail */
            detail?: components["schemas"]["ValidationError"][];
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
}
