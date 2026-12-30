export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      activity_events: {
        Row: {
          actor_id: string | null
          client_id: string | null
          created_at: string
          event_type: string
          id: string
          payload: NonNullable<Json>
          recipient_id: string | null
          subject_id: string
          subject_type: string
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          client_id?: string | null
          created_at?: string
          event_type: string
          id?: string
          payload?: NonNullable<Json>
          recipient_id?: string | null
          subject_id: string
          subject_type: string
        }
        Update: {
          actor_id?: string | null
          client_id?: string | null
          created_at?: string
          event_type?: string
          id?: string
          payload?: NonNullable<Json>
          recipient_id?: string | null
          subject_id?: string
          subject_type?: string
        }
        Relationships: []
      }
      ad_test_runs: {
        Row: {
          ad_set: string | null
          booked_calls: number | null
          campaign: string | null
          clicks: number | null
          client_id: string
          cost_per_booked_call: number | null
          cost_per_sale: number | null
          cpc: number | null
          cpl: number | null
          created_at: string
          created_by: string | null
          ctr: number | null
          end_date: string | null
          finished_at: string | null
          id: string
          impressions: number | null
          leads: number | null
          notes: string | null
          revenue: number | null
          roas: number | null
          sales: number | null
          spend: number | null
          start_date: string | null
          status: Database["public"]["Enums"]["ad_test_status"]
          test_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          ad_set?: string | null
          booked_calls?: number | null
          campaign?: string | null
          clicks?: number | null
          client_id: string
          cost_per_booked_call?: never
          cost_per_sale?: never
          cpc?: never
          cpl?: never
          created_at?: string
          created_by?: string | null
          ctr?: never
          end_date?: string | null
          finished_at?: string | null
          id?: string
          impressions?: number | null
          leads?: number | null
          notes?: string | null
          revenue?: number | null
          roas?: never
          sales?: number | null
          spend?: number | null
          start_date?: string | null
          status?: Database["public"]["Enums"]["ad_test_status"]
          test_id: string
          updated_at?: string
        }
        Update: {
          ad_set?: string | null
          booked_calls?: number | null
          campaign?: string | null
          clicks?: number | null
          client_id?: string
          cost_per_booked_call?: never
          cost_per_sale?: never
          cpc?: never
          cpl?: never
          created_at?: string
          created_by?: string | null
          ctr?: never
          end_date?: string | null
          finished_at?: string | null
          id?: string
          impressions?: number | null
          leads?: number | null
          notes?: string | null
          revenue?: number | null
          roas?: never
          sales?: number | null
          spend?: number | null
          start_date?: string | null
          status?: Database["public"]["Enums"]["ad_test_status"]
          test_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ad_test_runs_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "client_overview"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "ad_test_runs_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "client_performance_month_to_date"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "ad_test_runs_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_test_runs_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "my_overdue_launches"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "ad_test_runs_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "operational_group_portfolio"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "ad_test_runs_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_test_runs_test_id_fkey"
            columns: ["test_id"]
            isOneToOne: false
            referencedRelation: "ad_test_overview"
            referencedColumns: ["test_id"]
          },
          {
            foreignKeyName: "ad_test_runs_test_id_fkey"
            columns: ["test_id"]
            isOneToOne: false
            referencedRelation: "ad_tests"
            referencedColumns: ["id"]
          },
        ]
      }
      ad_tests: {
        Row: {
          angle: string
          archived_at: string | null
          awareness_level: Database["public"]["Enums"]["awareness_level"] | null
          created_at: string
          created_by: string | null
          creative_link: string | null
          format: Database["public"]["Enums"]["ad_format"] | null
          hook: string | null
          id: string
          notes: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          angle: string
          archived_at?: string | null
          awareness_level?:
            | Database["public"]["Enums"]["awareness_level"]
            | null
          created_at?: string
          created_by?: string | null
          creative_link?: string | null
          format?: Database["public"]["Enums"]["ad_format"] | null
          hook?: string | null
          id?: string
          notes?: string | null
          updated_at?: string
        }
        Update: {
          angle?: string
          archived_at?: string | null
          awareness_level?:
            | Database["public"]["Enums"]["awareness_level"]
            | null
          created_at?: string
          created_by?: string | null
          creative_link?: string | null
          format?: Database["public"]["Enums"]["ad_format"] | null
          hook?: string | null
          id?: string
          notes?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ad_tests_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      client_assets: {
        Row: {
          asset: Database["public"]["Enums"]["client_asset"]
          client_id: string
          created_at: string
          id: string
          link: string | null
          notes: string | null
          status: Database["public"]["Enums"]["asset_status"]
          status_changed_at: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          asset: Database["public"]["Enums"]["client_asset"]
          client_id: string
          created_at?: string
          id?: string
          link?: string | null
          notes?: string | null
          status?: Database["public"]["Enums"]["asset_status"]
          status_changed_at?: string | null
          updated_at?: string
        }
        Update: {
          asset?: Database["public"]["Enums"]["client_asset"]
          client_id?: string
          created_at?: string
          id?: string
          link?: string | null
          notes?: string | null
          status?: Database["public"]["Enums"]["asset_status"]
          status_changed_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_assets_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "client_overview"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "client_assets_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "client_performance_month_to_date"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "client_assets_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_assets_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "my_overdue_launches"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "client_assets_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "operational_group_portfolio"
            referencedColumns: ["client_id"]
          },
        ]
      }
      client_daily_snapshots: {
        Row: {
          ads_live: boolean
          captured_at: string
          client_id: string
          client_partner_id: string | null
          day: string
          in_pipeline: boolean
          is_building: boolean
          is_churned: boolean
          is_deleted: boolean
          is_paused: boolean
          niche_id: string | null
          phase: Database["public"]["Enums"]["client_phase"] | null
          pipeline_column: Database["public"]["Enums"]["client_phase"] | null
          source: string
          status_behavior: Database["public"]["Enums"]["client_status"] | null
          status_id: string | null
          vsl_recorded: boolean
        }
        ComputedFields: never
        Insert: {
          ads_live?: boolean
          captured_at?: string
          client_id: string
          client_partner_id?: string | null
          day: string
          in_pipeline?: boolean
          is_building?: boolean
          is_churned?: boolean
          is_deleted?: boolean
          is_paused?: boolean
          niche_id?: string | null
          phase?: Database["public"]["Enums"]["client_phase"] | null
          pipeline_column?: Database["public"]["Enums"]["client_phase"] | null
          source?: string
          status_behavior?: Database["public"]["Enums"]["client_status"] | null
          status_id?: string | null
          vsl_recorded?: boolean
        }
        Update: {
          ads_live?: boolean
          captured_at?: string
          client_id?: string
          client_partner_id?: string | null
          day?: string
          in_pipeline?: boolean
          is_building?: boolean
          is_churned?: boolean
          is_deleted?: boolean
          is_paused?: boolean
          niche_id?: string | null
          phase?: Database["public"]["Enums"]["client_phase"] | null
          pipeline_column?: Database["public"]["Enums"]["client_phase"] | null
          source?: string
          status_behavior?: Database["public"]["Enums"]["client_status"] | null
          status_id?: string | null
          vsl_recorded?: boolean
        }
        Relationships: []
      }
      client_partners: {
        Row: {
          archived_at: string | null
          created_at: string
          id: string
          name: string
          profile_id: string | null
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          archived_at?: string | null
          created_at?: string
          id?: string
          name: string
          profile_id?: string | null
          sort_order?: number
          updated_at?: string
        }
        Update: {
          archived_at?: string | null
          created_at?: string
          id?: string
          name?: string
          profile_id?: string | null
          sort_order?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_partners_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      client_requirements: {
        Row: {
          client_id: string
          created_at: string
          id: string
          link: string | null
          notes: string | null
          requirement_id: string
          status: Database["public"]["Enums"]["asset_status"]
          status_changed_at: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          client_id: string
          created_at?: string
          id?: string
          link?: string | null
          notes?: string | null
          requirement_id: string
          status?: Database["public"]["Enums"]["asset_status"]
          status_changed_at?: string | null
          updated_at?: string
        }
        Update: {
          client_id?: string
          created_at?: string
          id?: string
          link?: string | null
          notes?: string | null
          requirement_id?: string
          status?: Database["public"]["Enums"]["asset_status"]
          status_changed_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_requirements_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "client_overview"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "client_requirements_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "client_performance_month_to_date"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "client_requirements_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_requirements_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "my_overdue_launches"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "client_requirements_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "operational_group_portfolio"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "client_requirements_requirement_id_fkey"
            columns: ["requirement_id"]
            isOneToOne: false
            referencedRelation: "stage_requirements"
            referencedColumns: ["id"]
          },
        ]
      }
      client_statuses: {
        Row: {
          behavior: Database["public"]["Enums"]["client_status"]
          color: string
          created_at: string
          description: string
          display_order: number
          id: string
          is_active: boolean
          is_default: boolean
          key: string
          name: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          behavior: Database["public"]["Enums"]["client_status"]
          color?: string
          created_at?: string
          description?: string
          display_order?: number
          id?: string
          is_active?: boolean
          is_default?: boolean
          key: string
          name: string
          updated_at?: string
        }
        Update: {
          behavior?: Database["public"]["Enums"]["client_status"]
          color?: string
          created_at?: string
          description?: string
          display_order?: number
          id?: string
          is_active?: boolean
          is_default?: boolean
          key?: string
          name?: string
          updated_at?: string
        }
        Relationships: []
      }
      clients: {
        Row: {
          ad_account_id: string | null
          assigned_am_id: string | null
          business: string | null
          client_partner_id: string | null
          client_partner_user_id: string | null
          close_model: Database["public"]["Enums"]["close_model"] | null
          close_model_id: string | null
          created_at: string
          crm: string | null
          crm_id: string | null
          expected_launch_date: string | null
          id: string
          last_update: string
          launched_on: string | null
          links: string | null
          missing_from_client: string | null
          monthly_ad_budget: number | null
          name: string
          next_step: string | null
          niche_id: string | null
          notes: string | null
          offer: Database["public"]["Enums"]["client_offer"] | null
          onboarding_form:
            | Database["public"]["Enums"]["onboarding_form_status"]
            | null
          onboarding_started_at: string | null
          phase: Database["public"]["Enums"]["client_phase"]
          stage_entered_at: string
          status_id: string
          ticket: number | null
          updated_at: string
          website_platform: string | null
        }
        ComputedFields: never
        Insert: {
          ad_account_id?: string | null
          assigned_am_id?: string | null
          business?: string | null
          client_partner_id?: string | null
          client_partner_user_id?: string | null
          close_model?: Database["public"]["Enums"]["close_model"] | null
          close_model_id?: string | null
          created_at?: string
          crm?: string | null
          crm_id?: string | null
          expected_launch_date?: string | null
          id?: string
          last_update?: string
          launched_on?: string | null
          links?: string | null
          missing_from_client?: string | null
          monthly_ad_budget?: number | null
          name: string
          next_step?: string | null
          niche_id?: string | null
          notes?: string | null
          offer?: Database["public"]["Enums"]["client_offer"] | null
          onboarding_form?:
            | Database["public"]["Enums"]["onboarding_form_status"]
            | null
          onboarding_started_at?: string | null
          phase?: Database["public"]["Enums"]["client_phase"]
          stage_entered_at?: string
          status_id: string
          ticket?: number | null
          updated_at?: string
          website_platform?: string | null
        }
        Update: {
          ad_account_id?: string | null
          assigned_am_id?: string | null
          business?: string | null
          client_partner_id?: string | null
          client_partner_user_id?: string | null
          close_model?: Database["public"]["Enums"]["close_model"] | null
          close_model_id?: string | null
          created_at?: string
          crm?: string | null
          crm_id?: string | null
          expected_launch_date?: string | null
          id?: string
          last_update?: string
          launched_on?: string | null
          links?: string | null
          missing_from_client?: string | null
          monthly_ad_budget?: number | null
          name?: string
          next_step?: string | null
          niche_id?: string | null
          notes?: string | null
          offer?: Database["public"]["Enums"]["client_offer"] | null
          onboarding_form?:
            | Database["public"]["Enums"]["onboarding_form_status"]
            | null
          onboarding_started_at?: string | null
          phase?: Database["public"]["Enums"]["client_phase"]
          stage_entered_at?: string
          status_id?: string
          ticket?: number | null
          updated_at?: string
          website_platform?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "clients_assigned_am_id_fkey"
            columns: ["assigned_am_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "clients_client_partner_id_fkey"
            columns: ["client_partner_id"]
            isOneToOne: false
            referencedRelation: "client_partners"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "clients_client_partner_user_id_fkey"
            columns: ["client_partner_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "clients_close_model_id_fkey"
            columns: ["close_model_id"]
            isOneToOne: false
            referencedRelation: "close_models"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "clients_crm_id_fkey"
            columns: ["crm_id"]
            isOneToOne: false
            referencedRelation: "crms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "clients_niche_id_fkey"
            columns: ["niche_id"]
            isOneToOne: false
            referencedRelation: "niches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "clients_status_id_fkey"
            columns: ["status_id"]
            isOneToOne: false
            referencedRelation: "client_statuses"
            referencedColumns: ["id"]
          },
        ]
      }
      close_models: {
        Row: {
          archived_at: string | null
          created_at: string
          id: string
          name: string
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          archived_at?: string | null
          created_at?: string
          id?: string
          name: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          archived_at?: string | null
          created_at?: string
          id?: string
          name?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      crms: {
        Row: {
          archived_at: string | null
          created_at: string
          id: string
          name: string
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          archived_at?: string | null
          created_at?: string
          id?: string
          name: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          archived_at?: string | null
          created_at?: string
          id?: string
          name?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      meta_account_events: {
        Row: {
          action_type: string
          ad_account_id: string
          client_id: string
          has_value: boolean
        }
        ComputedFields: never
        Insert: {
          action_type: string
          ad_account_id: string
          client_id: string
          has_value?: boolean
        }
        Update: {
          action_type?: string
          ad_account_id?: string
          client_id?: string
          has_value?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "meta_account_events_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "client_overview"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "meta_account_events_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "client_performance_month_to_date"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "meta_account_events_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meta_account_events_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "my_overdue_launches"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "meta_account_events_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "operational_group_portfolio"
            referencedColumns: ["client_id"]
          },
        ]
      }
      meta_connections: {
        Row: {
          account_name: string | null
          ad_account_id: string
          client_id: string
          currency: string | null
          last_attempt_at: string | null
          last_error: string | null
          last_success_at: string | null
          lead_action_type: string | null
          purchase_action_type: string | null
          status: string
          timezone_name: string | null
        }
        ComputedFields: never
        Insert: {
          account_name?: string | null
          ad_account_id: string
          client_id: string
          currency?: string | null
          last_attempt_at?: string | null
          last_error?: string | null
          last_success_at?: string | null
          lead_action_type?: string | null
          purchase_action_type?: string | null
          status: string
          timezone_name?: string | null
        }
        Update: {
          account_name?: string | null
          ad_account_id?: string
          client_id?: string
          currency?: string | null
          last_attempt_at?: string | null
          last_error?: string | null
          last_success_at?: string | null
          lead_action_type?: string | null
          purchase_action_type?: string | null
          status?: string
          timezone_name?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "meta_connections_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: true
            referencedRelation: "client_overview"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "meta_connections_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: true
            referencedRelation: "client_performance_month_to_date"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "meta_connections_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: true
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meta_connections_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: true
            referencedRelation: "my_overdue_launches"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "meta_connections_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: true
            referencedRelation: "operational_group_portfolio"
            referencedColumns: ["client_id"]
          },
        ]
      }
      meta_daily_insights: {
        Row: {
          action_values: Json | null
          actions: Json | null
          ad_account_id: string
          campaign_id: string
          campaign_name: string | null
          clicks: number | null
          client_id: string
          day: string
          impressions: number | null
          landing_page_views: number | null
          link_clicks: number | null
          spend: number | null
          synced_at: string
        }
        ComputedFields: never
        Insert: {
          action_values?: Json | null
          actions?: Json | null
          ad_account_id: string
          campaign_id: string
          campaign_name?: string | null
          clicks?: number | null
          client_id: string
          day: string
          impressions?: number | null
          landing_page_views?: number | null
          link_clicks?: number | null
          spend?: number | null
          synced_at?: string
        }
        Update: {
          action_values?: Json | null
          actions?: Json | null
          ad_account_id?: string
          campaign_id?: string
          campaign_name?: string | null
          clicks?: number | null
          client_id?: string
          day?: string
          impressions?: number | null
          landing_page_views?: number | null
          link_clicks?: number | null
          spend?: number | null
          synced_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "meta_daily_insights_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "client_overview"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "meta_daily_insights_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "client_performance_month_to_date"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "meta_daily_insights_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meta_daily_insights_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "my_overdue_launches"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "meta_daily_insights_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "operational_group_portfolio"
            referencedColumns: ["client_id"]
          },
        ]
      }
      meta_imported_days: {
        Row: {
          action_values: Json | null
          actions: Json | null
          ad_account_id: string
          client_id: string
          day: string
          day_closed: boolean
          impressions: number | null
          landing_page_views: number | null
          link_clicks: number | null
          spend: number | null
          synced_at: string
        }
        ComputedFields: never
        Insert: {
          action_values?: Json | null
          actions?: Json | null
          ad_account_id: string
          client_id: string
          day: string
          day_closed: boolean
          impressions?: number | null
          landing_page_views?: number | null
          link_clicks?: number | null
          spend?: number | null
          synced_at?: string
        }
        Update: {
          action_values?: Json | null
          actions?: Json | null
          ad_account_id?: string
          client_id?: string
          day?: string
          day_closed?: boolean
          impressions?: number | null
          landing_page_views?: number | null
          link_clicks?: number | null
          spend?: number | null
          synced_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "meta_imported_days_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "client_overview"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "meta_imported_days_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "client_performance_month_to_date"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "meta_imported_days_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meta_imported_days_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "my_overdue_launches"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "meta_imported_days_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "operational_group_portfolio"
            referencedColumns: ["client_id"]
          },
        ]
      }
      niches: {
        Row: {
          archived_at: string | null
          created_at: string
          id: string
          name: string
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          archived_at?: string | null
          created_at?: string
          id?: string
          name: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          archived_at?: string | null
          created_at?: string
          id?: string
          name?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      notifications: {
        Row: {
          body: string
          client_id: string | null
          created_at: string
          event_id: string
          id: string
          read_at: string | null
          recipient_id: string
          title: string
          type: string
        }
        ComputedFields: never
        Insert: {
          body: string
          client_id?: string | null
          created_at?: string
          event_id: string
          id?: string
          read_at?: string | null
          recipient_id: string
          title: string
          type: string
        }
        Update: {
          body?: string
          client_id?: string | null
          created_at?: string
          event_id?: string
          id?: string
          read_at?: string | null
          recipient_id?: string
          title?: string
          type?: string
        }
        Relationships: []
      }
      operational_group_memberships: {
        Row: {
          added_by: string | null
          created_at: string
          group_id: string
          profile_id: string
        }
        ComputedFields: never
        Insert: {
          added_by?: string | null
          created_at?: string
          group_id: string
          profile_id: string
        }
        Update: {
          added_by?: string | null
          created_at?: string
          group_id?: string
          profile_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "operational_group_memberships_added_by_fkey"
            columns: ["added_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "operational_group_memberships_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "operational_group_portfolio"
            referencedColumns: ["group_id"]
          },
          {
            foreignKeyName: "operational_group_memberships_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "operational_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "operational_group_memberships_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      operational_groups: {
        Row: {
          created_at: string
          created_by: string | null
          description: string | null
          id: string
          is_active: boolean
          leader_id: string | null
          name: string
          parent_group_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          is_active?: boolean
          leader_id?: string | null
          name: string
          parent_group_id?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          is_active?: boolean
          leader_id?: string | null
          name?: string
          parent_group_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "operational_groups_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "operational_groups_leader_id_fkey"
            columns: ["leader_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "operational_groups_parent_group_id_fkey"
            columns: ["parent_group_id"]
            isOneToOne: false
            referencedRelation: "operational_group_portfolio"
            referencedColumns: ["group_id"]
          },
          {
            foreignKeyName: "operational_groups_parent_group_id_fkey"
            columns: ["parent_group_id"]
            isOneToOne: false
            referencedRelation: "operational_groups"
            referencedColumns: ["id"]
          },
        ]
      }
      performance_report_campaigns: {
        Row: {
          booked_calls: number | null
          booking_rate: number | null
          campaign_name: string
          clicks: number | null
          close_rate: number | null
          connect_rate: number | null
          cost_per_booked_call: number | null
          cost_per_sale: number | null
          cpc: number | null
          cpl: number | null
          created_at: string
          ctr: number | null
          id: string
          impressions: number | null
          leads: number | null
          opt_in_rate: number | null
          page_views: number | null
          report_id: string
          revenue: number | null
          roas: number | null
          sales: number | null
          spend: number | null
        }
        ComputedFields: never
        Insert: {
          booked_calls?: number | null
          booking_rate?: never
          campaign_name: string
          clicks?: number | null
          close_rate?: never
          connect_rate?: never
          cost_per_booked_call?: never
          cost_per_sale?: never
          cpc?: never
          cpl?: never
          created_at?: string
          ctr?: never
          id?: string
          impressions?: number | null
          leads?: number | null
          opt_in_rate?: never
          page_views?: number | null
          report_id: string
          revenue?: number | null
          roas?: never
          sales?: number | null
          spend?: number | null
        }
        Update: {
          booked_calls?: number | null
          booking_rate?: never
          campaign_name?: string
          clicks?: number | null
          close_rate?: never
          connect_rate?: never
          cost_per_booked_call?: never
          cost_per_sale?: never
          cpc?: never
          cpl?: never
          created_at?: string
          ctr?: never
          id?: string
          impressions?: number | null
          leads?: number | null
          opt_in_rate?: never
          page_views?: number | null
          report_id?: string
          revenue?: number | null
          roas?: never
          sales?: number | null
          spend?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "performance_report_campaigns_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: false
            referencedRelation: "performance_reports"
            referencedColumns: ["id"]
          },
        ]
      }
      performance_reports: {
        Row: {
          booked_calls: number | null
          booking_rate: number | null
          clicks: number | null
          client_id: string
          close_rate: number | null
          connect_rate: number | null
          cost_per_booked_call: number | null
          cost_per_sale: number | null
          cpc: number | null
          cpl: number | null
          created_at: string
          ctr: number | null
          id: string
          impressions: number | null
          leads: number | null
          notes: string | null
          opt_in_rate: number | null
          page_views: number | null
          period: string
          period_end: string
          revenue: number | null
          roas: number | null
          sales: number | null
          spend: number | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          booked_calls?: number | null
          booking_rate?: never
          clicks?: number | null
          client_id: string
          close_rate?: never
          connect_rate?: never
          cost_per_booked_call?: never
          cost_per_sale?: never
          cpc?: never
          cpl?: never
          created_at?: string
          ctr?: never
          id?: string
          impressions?: number | null
          leads?: number | null
          notes?: string | null
          opt_in_rate?: never
          page_views?: number | null
          period: string
          period_end: string
          revenue?: number | null
          roas?: never
          sales?: number | null
          spend?: number | null
          updated_at?: string
        }
        Update: {
          booked_calls?: number | null
          booking_rate?: never
          clicks?: number | null
          client_id?: string
          close_rate?: never
          connect_rate?: never
          cost_per_booked_call?: never
          cost_per_sale?: never
          cpc?: never
          cpl?: never
          created_at?: string
          ctr?: never
          id?: string
          impressions?: number | null
          leads?: number | null
          notes?: string | null
          opt_in_rate?: never
          page_views?: number | null
          period?: string
          period_end?: string
          revenue?: number | null
          roas?: never
          sales?: number | null
          spend?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "performance_reports_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "client_overview"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "performance_reports_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "client_performance_month_to_date"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "performance_reports_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "performance_reports_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "my_overdue_launches"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "performance_reports_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "operational_group_portfolio"
            referencedColumns: ["client_id"]
          },
        ]
      }
      profiles: {
        Row: {
          avatar_url: string | null
          created_at: string
          deactivated_at: string | null
          email: string | null
          full_name: string | null
          id: string
          is_active: boolean
          is_manager: boolean | null
          job_title: string | null
          phone: string | null
          role: Database["public"]["Enums"]["user_role"]
        }
        ComputedFields: never
        Insert: {
          avatar_url?: string | null
          created_at?: string
          deactivated_at?: string | null
          email?: string | null
          full_name?: string | null
          id: string
          is_active?: boolean
          is_manager?: never
          job_title?: string | null
          phone?: string | null
          role?: Database["public"]["Enums"]["user_role"]
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          deactivated_at?: string | null
          email?: string | null
          full_name?: string | null
          id?: string
          is_active?: boolean
          is_manager?: never
          job_title?: string | null
          phone?: string | null
          role?: Database["public"]["Enums"]["user_role"]
        }
        Relationships: []
      }
      stage_requirement_close_models: {
        Row: {
          close_model_id: string
          created_at: string
          requirement_id: string
        }
        ComputedFields: never
        Insert: {
          close_model_id: string
          created_at?: string
          requirement_id: string
        }
        Update: {
          close_model_id?: string
          created_at?: string
          requirement_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "stage_requirement_close_models_close_model_id_fkey"
            columns: ["close_model_id"]
            isOneToOne: false
            referencedRelation: "close_models"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stage_requirement_close_models_requirement_id_fkey"
            columns: ["requirement_id"]
            isOneToOne: false
            referencedRelation: "stage_requirements"
            referencedColumns: ["id"]
          },
        ]
      }
      stage_requirements: {
        Row: {
          archived_at: string | null
          created_at: string
          id: string
          legacy_asset: Database["public"]["Enums"]["client_asset"] | null
          name: string
          sort_order: number
          stage: Database["public"]["Enums"]["client_phase"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          archived_at?: string | null
          created_at?: string
          id?: string
          legacy_asset?: Database["public"]["Enums"]["client_asset"] | null
          name: string
          sort_order?: number
          stage: Database["public"]["Enums"]["client_phase"]
          updated_at?: string
        }
        Update: {
          archived_at?: string | null
          created_at?: string
          id?: string
          legacy_asset?: Database["public"]["Enums"]["client_asset"] | null
          name?: string
          sort_order?: number
          stage?: Database["public"]["Enums"]["client_phase"]
          updated_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      ad_test_overview: {
        Row: {
          angle: string | null
          archived_at: string | null
          awareness_level: Database["public"]["Enums"]["awareness_level"] | null
          client_count: number | null
          created_at: string | null
          created_by: string | null
          creative_link: string | null
          finished_run_count: number | null
          format: Database["public"]["Enums"]["ad_format"] | null
          hook: string | null
          is_archived: boolean | null
          is_running: boolean | null
          last_booked_calls: number | null
          last_cost_per_booked_call: number | null
          last_cost_per_sale: number | null
          last_cpl: number | null
          last_finished_at: string | null
          last_finished_client_id: string | null
          last_finished_client_name: string | null
          last_finished_run_id: string | null
          last_leads: number | null
          last_result: Database["public"]["Enums"]["ad_test_status"] | null
          last_revenue: number | null
          last_roas: number | null
          last_sales: number | null
          last_spend: number | null
          loser_count: number | null
          notes: string | null
          open_run_ad_set: string | null
          open_run_booked_calls: number | null
          open_run_campaign: string | null
          open_run_clicks: number | null
          open_run_client_id: string | null
          open_run_client_name: string | null
          open_run_cost_per_booked_call: number | null
          open_run_cost_per_sale: number | null
          open_run_cpc: number | null
          open_run_cpl: number | null
          open_run_ctr: number | null
          open_run_end_date: string | null
          open_run_id: string | null
          open_run_impressions: number | null
          open_run_leads: number | null
          open_run_notes: string | null
          open_run_revenue: number | null
          open_run_roas: number | null
          open_run_sales: number | null
          open_run_spend: number | null
          open_run_start_date: string | null
          open_run_started_at: string | null
          open_run_status: Database["public"]["Enums"]["ad_test_status"] | null
          open_run_updated_at: string | null
          run_count: number | null
          status: Database["public"]["Enums"]["ad_test_status"] | null
          test_id: string | null
          updated_at: string | null
          winner_count: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "ad_test_runs_client_id_fkey"
            columns: ["last_finished_client_id"]
            isOneToOne: false
            referencedRelation: "client_overview"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "ad_test_runs_client_id_fkey"
            columns: ["open_run_client_id"]
            isOneToOne: false
            referencedRelation: "client_overview"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "ad_test_runs_client_id_fkey"
            columns: ["last_finished_client_id"]
            isOneToOne: false
            referencedRelation: "client_performance_month_to_date"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "ad_test_runs_client_id_fkey"
            columns: ["open_run_client_id"]
            isOneToOne: false
            referencedRelation: "client_performance_month_to_date"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "ad_test_runs_client_id_fkey"
            columns: ["last_finished_client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_test_runs_client_id_fkey"
            columns: ["open_run_client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_test_runs_client_id_fkey"
            columns: ["last_finished_client_id"]
            isOneToOne: false
            referencedRelation: "my_overdue_launches"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "ad_test_runs_client_id_fkey"
            columns: ["open_run_client_id"]
            isOneToOne: false
            referencedRelation: "my_overdue_launches"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "ad_test_runs_client_id_fkey"
            columns: ["last_finished_client_id"]
            isOneToOne: false
            referencedRelation: "operational_group_portfolio"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "ad_test_runs_client_id_fkey"
            columns: ["open_run_client_id"]
            isOneToOne: false
            referencedRelation: "operational_group_portfolio"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "ad_tests_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      am_operation_overview: {
        Row: {
          ad_tests_live: number | null
          am_id: string | null
          assets_awaiting_approval: number | null
          assets_done: number | null
          assets_not_approved: number | null
          assets_total: number | null
          booked_calls: number | null
          client_partner_ids: string[] | null
          client_partners: string[] | null
          clients: number | null
          clients_active: number | null
          clients_building: number | null
          clients_churn: number | null
          clients_live: number | null
          clients_missing_info: number | null
          clients_no_report: number | null
          clients_onboarding: number | null
          clients_paused: number | null
          clients_stale: number | null
          leads: number | null
          spend: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "clients_assigned_am_id_fkey"
            columns: ["am_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      client_meta_status: {
        Row: {
          account_name: string | null
          ad_account_id: string | null
          available_action_types: string[] | null
          client_id: string | null
          currency: string | null
          last_error: string | null
          last_success_at: string | null
          lead_action_type: string | null
          meta_fields: string[] | null
          purchase_action_type: string | null
          state: string | null
          timezone_name: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      client_overview: {
        Row: {
          ad_account_id: string | null
          ad_tests_live: number | null
          ad_tests_total: number | null
          ad_tests_winners: number | null
          ads_live: boolean | null
          assets_done: number | null
          assets_in_progress: number | null
          assets_not_approved: number | null
          assets_not_started: number | null
          assets_pct: number | null
          assets_sent: number | null
          assets_total: number | null
          assigned_am_id: string | null
          attention_reasons: string[] | null
          business: string | null
          client_id: string | null
          client_partner: string | null
          client_partner_id: string | null
          client_partner_user_id: string | null
          close_model: Database["public"]["Enums"]["close_model"] | null
          close_model_id: string | null
          close_model_name: string | null
          created_at: string | null
          crm: string | null
          crm_id: string | null
          crm_name: string | null
          days_in_stage: number | null
          days_overdue: number | null
          days_since_update: number | null
          expected_launch_date: string | null
          in_pipeline: boolean | null
          is_building: boolean | null
          is_churned: boolean | null
          is_inactive: boolean | null
          is_paused: boolean | null
          is_stalled: boolean | null
          last_asset_update: string | null
          last_update: string | null
          launch_status: string | null
          launched_on: string | null
          links: string | null
          missing_from_client: string | null
          monthly_ad_budget: number | null
          mtd_booked_calls: number | null
          mtd_booking_rate: number | null
          mtd_clicks: number | null
          mtd_close_rate: number | null
          mtd_connect_rate: number | null
          mtd_cost_per_booked_call: number | null
          mtd_cost_per_sale: number | null
          mtd_covered_days: number | null
          mtd_covered_from: string | null
          mtd_covered_to: string | null
          mtd_cpc: number | null
          mtd_cpl: number | null
          mtd_ctr: number | null
          mtd_impressions: number | null
          mtd_leads: number | null
          mtd_opt_in_rate: number | null
          mtd_page_views: number | null
          mtd_report_count: number | null
          mtd_revenue: number | null
          mtd_roas: number | null
          mtd_sales: number | null
          mtd_spend: number | null
          name: string | null
          needs_attention: boolean | null
          next_step: string | null
          niche_id: string | null
          niche_name: string | null
          notes: string | null
          offer: Database["public"]["Enums"]["client_offer"] | null
          onboarding_form:
            | Database["public"]["Enums"]["onboarding_form_status"]
            | null
          onboarding_started_at: string | null
          phase: Database["public"]["Enums"]["client_phase"] | null
          pipeline_column: Database["public"]["Enums"]["client_phase"] | null
          risk_score: number | null
          stage_entered_at: string | null
          stage_number: number | null
          stage_pct: number | null
          stage_requirements_done: number | null
          stage_requirements_total: number | null
          stage_total: number | null
          status_behavior: Database["public"]["Enums"]["client_status"] | null
          status_color: string | null
          status_id: string | null
          status_key: string | null
          status_name: string | null
          ticket: number | null
          updated_at: string | null
          vsl_recorded: boolean | null
          website_platform: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "clients_assigned_am_id_fkey"
            columns: ["assigned_am_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "clients_client_partner_id_fkey"
            columns: ["client_partner_id"]
            isOneToOne: false
            referencedRelation: "client_partners"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "clients_client_partner_user_id_fkey"
            columns: ["client_partner_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "clients_close_model_id_fkey"
            columns: ["close_model_id"]
            isOneToOne: false
            referencedRelation: "close_models"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "clients_crm_id_fkey"
            columns: ["crm_id"]
            isOneToOne: false
            referencedRelation: "crms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "clients_niche_id_fkey"
            columns: ["niche_id"]
            isOneToOne: false
            referencedRelation: "niches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "clients_status_id_fkey"
            columns: ["status_id"]
            isOneToOne: false
            referencedRelation: "client_statuses"
            referencedColumns: ["id"]
          },
        ]
      }
      client_performance_month_to_date: {
        Row: {
          booked_calls: number | null
          booking_rate: number | null
          clicks: number | null
          client_id: string | null
          close_rate: number | null
          connect_rate: number | null
          cost_per_booked_call: number | null
          cost_per_sale: number | null
          covered_days: number | null
          covered_from: string | null
          covered_to: string | null
          cpc: number | null
          cpl: number | null
          ctr: number | null
          impressions: number | null
          leads: number | null
          opt_in_rate: number | null
          page_views: number | null
          previous_booked_calls: number | null
          previous_booking_rate: number | null
          previous_clicks: number | null
          previous_close_rate: number | null
          previous_connect_rate: number | null
          previous_cost_per_booked_call: number | null
          previous_covered_days: number | null
          previous_cpl: number | null
          previous_leads: number | null
          previous_opt_in_rate: number | null
          previous_page_views: number | null
          previous_report_count: number | null
          previous_revenue: number | null
          previous_roas: number | null
          previous_sales: number | null
          previous_spend: number | null
          previous_window_end: string | null
          previous_window_start: string | null
          report_count: number | null
          revenue: number | null
          roas: number | null
          sales: number | null
          spend: number | null
          window_end: string | null
          window_start: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      client_requirements_scoped: {
        Row: {
          applies: boolean | null
          client_id: string | null
          created_at: string | null
          id: string | null
          link: string | null
          notes: string | null
          requirement_id: string | null
          status: Database["public"]["Enums"]["asset_status"] | null
          status_changed_at: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      close_model_checklists: {
        Row: {
          client_count: number | null
          close_model_id: string | null
          requirement_count: number | null
        }
        ComputedFields: never
        Relationships: []
      }
      my_overdue_launches: {
        Row: {
          business: string | null
          client_id: string | null
          days_overdue: number | null
          expected_launch_date: string | null
          name: string | null
          phase: Database["public"]["Enums"]["client_phase"] | null
        }
        ComputedFields: never
        Relationships: []
      }
      operational_group_portfolio: {
        Row: {
          client_id: string | null
          client_partner: string | null
          client_partner_id: string | null
          group_id: string | null
          group_name: string | null
          leader_id: string | null
          member_id: string | null
          parent_group_id: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "clients_client_partner_id_fkey"
            columns: ["client_partner_id"]
            isOneToOne: false
            referencedRelation: "client_partners"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "operational_group_memberships_profile_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "operational_groups_leader_id_fkey"
            columns: ["leader_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "operational_groups_parent_group_id_fkey"
            columns: ["parent_group_id"]
            isOneToOne: false
            referencedRelation: "operational_group_portfolio"
            referencedColumns: ["group_id"]
          },
          {
            foreignKeyName: "operational_groups_parent_group_id_fkey"
            columns: ["parent_group_id"]
            isOneToOne: false
            referencedRelation: "operational_groups"
            referencedColumns: ["id"]
          },
        ]
      }
      portfolio_performance_month_to_date: {
        Row: {
          active_clients: number | null
          booked_calls: number | null
          booking_rate: number | null
          clicks: number | null
          clients_with_data: number | null
          close_rate: number | null
          connect_rate: number | null
          cost_per_booked_call: number | null
          cost_per_sale: number | null
          cpc: number | null
          cpl: number | null
          ctr: number | null
          impressions: number | null
          leads: number | null
          opt_in_rate: number | null
          page_views: number | null
          revenue: number | null
          roas: number | null
          sales: number | null
          spend: number | null
          window_end: string | null
          window_start: string | null
        }
        ComputedFields: never
        Relationships: []
      }
    }
    Functions: {
      capture_client_daily_snapshots: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      copy_close_model_requirements: {
        Args: { p_source: string; p_target: string }
        Returns: number
      }
      create_ad_test_for_client: {
        Args: {
          angle: string
          awareness_level?: Database["public"]["Enums"]["awareness_level"]
          client_id: string
          creative_link?: string
          format?: Database["public"]["Enums"]["ad_format"]
          hook?: string
          notes?: string
        }
        Returns: {
          run_id: string
          test_id: string
        }[]
      }
      hook_before_user_created: { Args: { event: Json }; Returns: Json }
      import_client_partners: {
        Args: { names: string[] }
        Returns: {
          id: string
          name: string
          outcome: string
        }[]
      }
      import_clients: {
        Args: { batch: Json }
        Returns: {
          business: string
          client_id: string
          client_name: string
          outcome: string
          source_row: number
        }[]
      }
      import_close_models: {
        Args: { names: string[] }
        Returns: {
          id: string
          name: string
          outcome: string
        }[]
      }
      import_crms: {
        Args: { names: string[] }
        Returns: {
          id: string
          name: string
          outcome: string
        }[]
      }
      import_niches: {
        Args: { names: string[] }
        Returns: {
          id: string
          name: string
          outcome: string
        }[]
      }
      import_stage_requirements: {
        Args: {
          names: string[]
          stage: Database["public"]["Enums"]["client_phase"]
        }
        Returns: {
          id: string
          name: string
          outcome: string
        }[]
      }
      link_client_partner: {
        Args: { p_client_partner_id: string; p_profile_id: string }
        Returns: number
      }
      management_dashboard: {
        Args: {
          p_active_only?: boolean
          p_client_ids?: string[]
          p_client_partner_ids?: string[]
          p_compare_from?: string
          p_compare_to?: string
          p_from: string
          p_niche_ids?: string[]
          p_to: string
        }
        Returns: {
          active_clients: number
          as_of: string
          booked_calls: number
          booking_rate: number
          clients_in_scope: number
          clients_with_data: number
          close_rate: number
          compare_active_clients: number
          compare_as_of: string
          compare_booked_calls: number
          compare_booking_rate: number
          compare_clients_with_data: number
          compare_close_rate: number
          compare_cost_per_sale: number
          compare_covered_client_days: number
          compare_covered_days: number
          compare_days: number
          compare_from: string
          compare_leads: number
          compare_new_clients_120d: number
          compare_new_clients_30d: number
          compare_report_count: number
          compare_revenue: number
          compare_roas: number
          compare_sales: number
          compare_spend: number
          compare_to: string
          cost_per_sale: number
          covered_client_days: number
          covered_days: number
          leads: number
          new_clients_120d: number
          new_clients_30d: number
          period_days: number
          period_from: string
          period_to: string
          report_count: number
          revenue: number
          roas: number
          sales: number
          spend: number
        }[]
      }
      offboard_team_member: {
        Args: {
          client_assignments?: Json
          reassign_to_id?: string
          target_user_id: string
        }
        Returns: number
      }
      performance_by_client: {
        Args: {
          p_active_only?: boolean
          p_client_ids?: string[]
          p_client_partner_ids?: string[]
          p_compare_from?: string
          p_compare_to?: string
          p_from: string
          p_niche_ids?: string[]
          p_to: string
        }
        Returns: {
          booked_calls: number
          booking_rate: number
          clicks: number
          client_id: string
          close_rate: number
          compare_booked_calls: number
          compare_booking_rate: number
          compare_clicks: number
          compare_close_rate: number
          compare_connect_rate: number
          compare_cost_per_booking: number
          compare_cost_per_sale: number
          compare_covered_days: number
          compare_covered_from: string
          compare_covered_to: string
          compare_cpc: number
          compare_cpl: number
          compare_ctr: number
          compare_days: number
          compare_impressions: number
          compare_leads: number
          compare_opt_in_rate: number
          compare_page_views: number
          compare_report_count: number
          compare_revenue: number
          compare_roas: number
          compare_sales: number
          compare_spend: number
          connect_rate: number
          cost_per_booking: number
          cost_per_sale: number
          covered_days: number
          covered_from: string
          covered_to: string
          cpc: number
          cpl: number
          ctr: number
          impressions: number
          leads: number
          opt_in_rate: number
          page_views: number
          period_days: number
          report_count: number
          revenue: number
          roas: number
          sales: number
          spend: number
        }[]
      }
      performance_day_sources: {
        Args: { p_client_id: string; p_from: string; p_to: string }
        Returns: {
          day: string
          day_closed: boolean
          source: string
        }[]
      }
      performance_series: {
        Args: {
          p_active_only?: boolean
          p_by_client?: boolean
          p_client_ids?: string[]
          p_client_partner_ids?: string[]
          p_from: string
          p_niche_ids?: string[]
          p_to: string
        }
        Returns: {
          booked_calls: number
          booking_rate: number
          clicks: number
          client_id: string
          clients_with_data: number
          close_rate: number
          connect_rate: number
          cost_per_booking: number
          cost_per_sale: number
          cpc: number
          cpl: number
          ctr: number
          day: string
          impressions: number
          leads: number
          opt_in_rate: number
          page_views: number
          revenue: number
          roas: number
          sales: number
          spend: number
        }[]
      }
      performance_summary: {
        Args: {
          p_active_only?: boolean
          p_client_ids?: string[]
          p_client_partner_ids?: string[]
          p_compare_from?: string
          p_compare_to?: string
          p_from: string
          p_niche_ids?: string[]
          p_to: string
        }
        Returns: {
          booked_calls: number
          booking_rate: number
          clicks: number
          clients_in_scope: number
          clients_with_data: number
          close_rate: number
          compare_booked_calls: number
          compare_booking_rate: number
          compare_clicks: number
          compare_clients_with_data: number
          compare_close_rate: number
          compare_connect_rate: number
          compare_cost_per_booking: number
          compare_cost_per_sale: number
          compare_covered_client_days: number
          compare_covered_days: number
          compare_covered_from: string
          compare_covered_to: string
          compare_cpc: number
          compare_cpl: number
          compare_ctr: number
          compare_days: number
          compare_from: string
          compare_impressions: number
          compare_leads: number
          compare_opt_in_rate: number
          compare_page_views: number
          compare_report_count: number
          compare_revenue: number
          compare_roas: number
          compare_sales: number
          compare_spend: number
          compare_to: string
          connect_rate: number
          cost_per_booking: number
          cost_per_sale: number
          covered_client_days: number
          covered_days: number
          covered_from: string
          covered_to: string
          cpc: number
          cpl: number
          ctr: number
          impressions: number
          leads: number
          opt_in_rate: number
          page_views: number
          period_days: number
          period_from: string
          period_to: string
          report_count: number
          revenue: number
          roas: number
          sales: number
          spend: number
        }[]
      }
      pipeline_series: {
        Args: {
          p_client_ids?: string[]
          p_client_partner_ids?: string[]
          p_from: string
          p_niche_ids?: string[]
          p_to: string
        }
        Returns: {
          ads_live: number
          building: number
          churned: number
          clients: number
          day: string
          has_data: boolean
          in_pipeline: number
          onboarding: number
          paused: number
          stage_counts: Json
          vsl_recorded: number
        }[]
      }
      reactivate_team_member: {
        Args: { target_user_id: string }
        Returns: undefined
      }
      reorder_client_partners: { Args: { ids: string[] }; Returns: undefined }
      reorder_close_models: { Args: { ids: string[] }; Returns: undefined }
      reorder_crms: { Args: { ids: string[] }; Returns: undefined }
      reorder_niches: { Args: { ids: string[] }; Returns: undefined }
      reorder_stage_requirements: {
        Args: {
          ids: string[]
          stage: Database["public"]["Enums"]["client_phase"]
        }
        Returns: undefined
      }
      replace_meta_insights: {
        Args: {
          p_ad_account_id: string
          p_client_id: string
          p_closed_through: string
          p_rows: Json
          p_since: string
          p_until: string
        }
        Returns: number
      }
      set_meta_events: {
        Args: {
          p_client_id: string
          p_lead_action_type: string
          p_purchase_action_type: string
        }
        Returns: undefined
      }
      set_requirement_close_models: {
        Args: { p_close_model_ids: string[]; p_requirement_id: string }
        Returns: undefined
      }
      set_user_role: {
        Args: {
          requested_role: Database["public"]["Enums"]["user_role"]
          target_user_id: string
        }
        Returns: undefined
      }
      start_ad_test_run: {
        Args: { client_id: string; test_id: string }
        Returns: {
          ad_set: string | null
          booked_calls: number | null
          campaign: string | null
          clicks: number | null
          client_id: string
          cost_per_booked_call: number | null
          cost_per_sale: number | null
          cpc: number | null
          cpl: number | null
          created_at: string
          created_by: string | null
          ctr: number | null
          end_date: string | null
          finished_at: string | null
          id: string
          impressions: number | null
          leads: number | null
          notes: string | null
          revenue: number | null
          roas: number | null
          sales: number | null
          spend: number | null
          start_date: string | null
          status: Database["public"]["Enums"]["ad_test_status"]
          test_id: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "ad_test_runs"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      transfer_clients: { Args: { assignments: Json }; Returns: number }
    }
    Enums: {
      ad_format: "Video" | "Image" | "Carousel"
      ad_test_status:
        | "Idea"
        | "Briefed"
        | "In production"
        | "Live"
        | "Paused"
        | "Winner"
        | "Loser"
      asset_status:
        | "Not started"
        | "In progress"
        | "Sent"
        | "Approved"
        | "Not approved"
      awareness_level:
        | "Unaware"
        | "Problem aware"
        | "Solution aware"
        | "Product aware"
        | "Most aware"
      client_asset:
        | "intro_deck"
        | "landing_ty_page"
        | "vsl_script"
        | "vsl_recorded"
        | "ty_video"
        | "emails"
        | "ad_creatives"
        | "iclosed"
        | "ad_account"
      client_offer: "OSS" | "VSS" | "ISS"
      client_phase:
        | "Onboarding"
        | "Build"
        | "Approval"
        | "Editing"
        | "Go live"
        | "Optimize"
        | "Scale"
        | "Paused"
      client_status: "Active" | "Onboarding" | "Paused" | "Churn"
      close_model: "1 Call" | "2 Calls"
      onboarding_form_status: "Filled" | "Sent" | "Missing Info"
      user_role:
        | "admin"
        | "manager"
        | "media_buyer"
        | "account_manager"
        | "tech"
        | "client_partner"
        | "viewer"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      ad_format: ["Video", "Image", "Carousel"],
      ad_test_status: [
        "Idea",
        "Briefed",
        "In production",
        "Live",
        "Paused",
        "Winner",
        "Loser",
      ],
      asset_status: [
        "Not started",
        "In progress",
        "Sent",
        "Approved",
        "Not approved",
      ],
      awareness_level: [
        "Unaware",
        "Problem aware",
        "Solution aware",
        "Product aware",
        "Most aware",
      ],
      client_asset: [
        "intro_deck",
        "landing_ty_page",
        "vsl_script",
        "vsl_recorded",
        "ty_video",
        "emails",
        "ad_creatives",
        "iclosed",
        "ad_account",
      ],
      client_offer: ["OSS", "VSS", "ISS"],
      client_phase: [
        "Onboarding",
        "Build",
        "Approval",
        "Editing",
        "Go live",
        "Optimize",
        "Scale",
        "Paused",
      ],
      client_status: ["Active", "Onboarding", "Paused", "Churn"],
      close_model: ["1 Call", "2 Calls"],
      onboarding_form_status: ["Filled", "Sent", "Missing Info"],
      user_role: [
        "admin",
        "manager",
        "media_buyer",
        "account_manager",
        "tech",
        "client_partner",
        "viewer",
      ],
    },
  },
} as const
