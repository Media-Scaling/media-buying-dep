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
          payload: Json
          recipient_id: string | null
          subject_id: string
          subject_type: string
        }
        Insert: {
          actor_id?: string | null
          client_id?: string | null
          created_at?: string
          event_type: string
          id?: string
          payload?: Json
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
          payload?: Json
          recipient_id?: string | null
          subject_id?: string
          subject_type?: string
        }
        Relationships: []
      }
      ad_tests: {
        Row: {
          ad_set: string | null
          angle: string | null
          awareness_level: Database["public"]["Enums"]["awareness_level"] | null
          booked_calls: number | null
          campaign: string | null
          clicks: number | null
          client_id: string
          cost_per_booked_call: number | null
          cpc: number | null
          cpl: number | null
          created_at: string
          creative_link: string | null
          ctr: number | null
          end_date: string | null
          format: Database["public"]["Enums"]["ad_format"] | null
          hook: string | null
          id: string
          impressions: number | null
          leads: number | null
          notes: string | null
          spend: number | null
          start_date: string | null
          status: Database["public"]["Enums"]["ad_test_status"]
          updated_at: string
        }
        Insert: {
          ad_set?: string | null
          angle?: string | null
          awareness_level?:
            Database["public"]["Enums"]["awareness_level"] | null
          booked_calls?: number | null
          campaign?: string | null
          clicks?: number | null
          client_id: string
          cost_per_booked_call?: number | null
          cpc?: number | null
          cpl?: number | null
          created_at?: string
          creative_link?: string | null
          ctr?: number | null
          end_date?: string | null
          format?: Database["public"]["Enums"]["ad_format"] | null
          hook?: string | null
          id?: string
          impressions?: number | null
          leads?: number | null
          notes?: string | null
          spend?: number | null
          start_date?: string | null
          status?: Database["public"]["Enums"]["ad_test_status"]
          updated_at?: string
        }
        Update: {
          ad_set?: string | null
          angle?: string | null
          awareness_level?:
            Database["public"]["Enums"]["awareness_level"] | null
          booked_calls?: number | null
          campaign?: string | null
          clicks?: number | null
          client_id?: string
          cost_per_booked_call?: number | null
          cpc?: number | null
          cpl?: number | null
          created_at?: string
          creative_link?: string | null
          ctr?: number | null
          end_date?: string | null
          format?: Database["public"]["Enums"]["ad_format"] | null
          hook?: string | null
          id?: string
          impressions?: number | null
          leads?: number | null
          notes?: string | null
          spend?: number | null
          start_date?: string | null
          status?: Database["public"]["Enums"]["ad_test_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ad_tests_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "client_overview"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "ad_tests_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "client_performance_month_to_date"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "ad_tests_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_tests_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "operational_group_portfolio"
            referencedColumns: ["client_id"]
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
          sort_order: number
          updated_at: string
        }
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
          close_model: Database["public"]["Enums"]["close_model"] | null
          created_at: string
          crm: string | null
          id: string
          last_update: string
          links: string | null
          missing_from_client: string | null
          monthly_ad_budget: number | null
          name: string
          next_step: string | null
          niche_id: string | null
          notes: string | null
          offer: Database["public"]["Enums"]["client_offer"] | null
          onboarding_form:
            Database["public"]["Enums"]["onboarding_form_status"] | null
          phase: Database["public"]["Enums"]["client_phase"]
          status_id: string
          ticket: number | null
          updated_at: string
          website_platform: string | null
        }
        Insert: {
          ad_account_id?: string | null
          assigned_am_id?: string | null
          business?: string | null
          client_partner_id?: string | null
          close_model?: Database["public"]["Enums"]["close_model"] | null
          created_at?: string
          crm?: string | null
          id?: string
          last_update?: string
          links?: string | null
          missing_from_client?: string | null
          monthly_ad_budget?: number | null
          name: string
          next_step?: string | null
          niche_id?: string | null
          notes?: string | null
          offer?: Database["public"]["Enums"]["client_offer"] | null
          onboarding_form?:
            Database["public"]["Enums"]["onboarding_form_status"] | null
          phase?: Database["public"]["Enums"]["client_phase"]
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
          close_model?: Database["public"]["Enums"]["close_model"] | null
          created_at?: string
          crm?: string | null
          id?: string
          last_update?: string
          links?: string | null
          missing_from_client?: string | null
          monthly_ad_budget?: number | null
          name?: string
          next_step?: string | null
          niche_id?: string | null
          notes?: string | null
          offer?: Database["public"]["Enums"]["client_offer"] | null
          onboarding_form?:
            Database["public"]["Enums"]["onboarding_form_status"] | null
          phase?: Database["public"]["Enums"]["client_phase"]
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
      niches: {
        Row: {
          archived_at: string | null
          created_at: string
          id: string
          name: string
          sort_order: number
          updated_at: string
        }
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
          campaign_name: string
          clicks: number | null
          cost_per_booked_call: number | null
          cpc: number | null
          cpl: number | null
          created_at: string
          ctr: number | null
          id: string
          impressions: number | null
          leads: number | null
          report_id: string
          spend: number | null
          connect_rate: number | null
          booking_rate: number | null
          close_rate: number | null
          opt_in_rate: number | null
          cost_per_sale: number | null
          page_views: number | null
          revenue: number | null
          roas: number | null
          sales: number | null
        }
        Insert: {
          booked_calls?: number | null
          campaign_name: string
          clicks?: number | null
          cost_per_booked_call?: number | null
          cpc?: number | null
          cpl?: number | null
          created_at?: string
          ctr?: number | null
          id?: string
          impressions?: number | null
          leads?: number | null
          report_id: string
          spend?: number | null
          connect_rate?: number | null
          booking_rate?: number | null
          close_rate?: number | null
          opt_in_rate?: number | null
          cost_per_sale?: number | null
          page_views?: number | null
          revenue?: number | null
          roas?: number | null
          sales?: number | null
        }
        Update: {
          booked_calls?: number | null
          campaign_name?: string
          clicks?: number | null
          cost_per_booked_call?: number | null
          cpc?: number | null
          cpl?: number | null
          created_at?: string
          ctr?: number | null
          id?: string
          impressions?: number | null
          leads?: number | null
          report_id?: string
          spend?: number | null
          connect_rate?: number | null
          booking_rate?: number | null
          close_rate?: number | null
          opt_in_rate?: number | null
          cost_per_sale?: number | null
          page_views?: number | null
          revenue?: number | null
          roas?: number | null
          sales?: number | null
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
          clicks: number | null
          client_id: string
          cost_per_booked_call: number | null
          cpc: number | null
          cpl: number | null
          created_at: string
          ctr: number | null
          id: string
          impressions: number | null
          leads: number | null
          notes: string | null
          period: string
          period_end: string
          spend: number | null
          updated_at: string
          connect_rate: number | null
          booking_rate: number | null
          close_rate: number | null
          opt_in_rate: number | null
          cost_per_sale: number | null
          page_views: number | null
          revenue: number | null
          roas: number | null
          sales: number | null
        }
        Insert: {
          booked_calls?: number | null
          clicks?: number | null
          client_id: string
          cost_per_booked_call?: number | null
          cpc?: number | null
          cpl?: number | null
          created_at?: string
          ctr?: number | null
          id?: string
          impressions?: number | null
          leads?: number | null
          notes?: string | null
          period: string
          period_end: string
          spend?: number | null
          updated_at?: string
          connect_rate?: number | null
          booking_rate?: number | null
          close_rate?: number | null
          opt_in_rate?: number | null
          cost_per_sale?: number | null
          page_views?: number | null
          revenue?: number | null
          roas?: number | null
          sales?: number | null
        }
        Update: {
          booked_calls?: number | null
          clicks?: number | null
          client_id?: string
          cost_per_booked_call?: number | null
          cpc?: number | null
          cpl?: number | null
          created_at?: string
          ctr?: number | null
          id?: string
          impressions?: number | null
          leads?: number | null
          notes?: string | null
          period?: string
          period_end?: string
          spend?: number | null
          updated_at?: string
          connect_rate?: number | null
          booking_rate?: number | null
          close_rate?: number | null
          opt_in_rate?: number | null
          cost_per_sale?: number | null
          page_views?: number | null
          revenue?: number | null
          roas?: number | null
          sales?: number | null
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
        Insert: {
          avatar_url?: string | null
          created_at?: string
          deactivated_at?: string | null
          email?: string | null
          full_name?: string | null
          id: string
          is_active?: boolean
          is_manager?: boolean | null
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
          is_manager?: boolean | null
          job_title?: string | null
          phone?: string | null
          role?: Database["public"]["Enums"]["user_role"]
        }
        Relationships: []
      }
    }
    Views: {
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
          close_model: Database["public"]["Enums"]["close_model"] | null
          created_at: string | null
          crm: string | null
          days_since_update: number | null
          in_pipeline: boolean | null
          is_building: boolean | null
          is_churned: boolean | null
          is_inactive: boolean | null
          is_paused: boolean | null
          is_stalled: boolean | null
          last_asset_update: string | null
          last_update: string | null
          links: string | null
          missing_from_client: string | null
          monthly_ad_budget: number | null
          mtd_booked_calls: number | null
          mtd_clicks: number | null
          mtd_cost_per_booked_call: number | null
          mtd_covered_days: number | null
          mtd_covered_from: string | null
          mtd_covered_to: string | null
          mtd_cpc: number | null
          mtd_cpl: number | null
          mtd_ctr: number | null
          mtd_impressions: number | null
          mtd_leads: number | null
          mtd_report_count: number | null
          mtd_spend: number | null
          name: string | null
          needs_attention: boolean | null
          next_step: string | null
          niche_id: string | null
          niche_name: string | null
          notes: string | null
          offer: Database["public"]["Enums"]["client_offer"] | null
          onboarding_form:
            Database["public"]["Enums"]["onboarding_form_status"] | null
          phase: Database["public"]["Enums"]["client_phase"] | null
          pipeline_column: Database["public"]["Enums"]["client_phase"] | null
          risk_score: number | null
          stage_number: number | null
          stage_pct: number | null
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
          mtd_page_views: number | null
          mtd_sales: number | null
          mtd_revenue: number | null
          mtd_connect_rate: number | null
          mtd_booking_rate: number | null
          mtd_close_rate: number | null
          mtd_opt_in_rate: number | null
          mtd_cost_per_sale: number | null
          mtd_roas: number | null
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
          clicks: number | null
          client_id: string | null
          cost_per_booked_call: number | null
          covered_days: number | null
          covered_from: string | null
          covered_to: string | null
          cpc: number | null
          cpl: number | null
          ctr: number | null
          impressions: number | null
          leads: number | null
          previous_booked_calls: number | null
          previous_covered_days: number | null
          previous_cpl: number | null
          previous_leads: number | null
          previous_spend: number | null
          previous_window_end: string | null
          previous_window_start: string | null
          report_count: number | null
          spend: number | null
          window_end: string | null
          window_start: string | null
          page_views: number | null
          sales: number | null
          revenue: number | null
          connect_rate: number | null
          booking_rate: number | null
          close_rate: number | null
          opt_in_rate: number | null
          cost_per_sale: number | null
          roas: number | null
          previous_report_count: number | null
          previous_clicks: number | null
          previous_page_views: number | null
          previous_sales: number | null
          previous_revenue: number | null
          previous_connect_rate: number | null
          previous_booking_rate: number | null
          previous_close_rate: number | null
          previous_opt_in_rate: number | null
          previous_cost_per_booked_call: number | null
          previous_roas: number | null
        }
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
          clicks: number | null
          clients_with_data: number | null
          cost_per_booked_call: number | null
          cpc: number | null
          cpl: number | null
          ctr: number | null
          impressions: number | null
          leads: number | null
          spend: number | null
          window_end: string | null
          window_start: string | null
          page_views: number | null
          sales: number | null
          revenue: number | null
          connect_rate: number | null
          booking_rate: number | null
          close_rate: number | null
          opt_in_rate: number | null
          cost_per_sale: number | null
          roas: number | null
        }
        Relationships: []
      }
    }
    Functions: {
      capture_client_daily_snapshots: { Args: never; Returns: number }
      hook_before_user_created: { Args: { event: Json }; Returns: Json }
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
      import_client_partners: {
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
          client_id: string
          period_days: number
          compare_days: number | null
          report_count: number
          covered_days: number
          covered_from: string | null
          covered_to: string | null
          spend: number | null
          impressions: number | null
          clicks: number | null
          page_views: number | null
          leads: number | null
          booked_calls: number | null
          sales: number | null
          revenue: number | null
          ctr: number | null
          cpc: number | null
          connect_rate: number | null
          booking_rate: number | null
          close_rate: number | null
          opt_in_rate: number | null
          cpl: number | null
          cost_per_booking: number | null
          cost_per_sale: number | null
          roas: number | null
          compare_report_count: number | null
          compare_covered_days: number | null
          compare_covered_from: string | null
          compare_covered_to: string | null
          compare_spend: number | null
          compare_impressions: number | null
          compare_clicks: number | null
          compare_page_views: number | null
          compare_leads: number | null
          compare_booked_calls: number | null
          compare_sales: number | null
          compare_revenue: number | null
          compare_ctr: number | null
          compare_cpc: number | null
          compare_connect_rate: number | null
          compare_booking_rate: number | null
          compare_close_rate: number | null
          compare_opt_in_rate: number | null
          compare_cpl: number | null
          compare_cost_per_booking: number | null
          compare_cost_per_sale: number | null
          compare_roas: number | null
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
          day: string
          client_id: string | null
          clients_with_data: number
          spend: number | null
          impressions: number | null
          clicks: number | null
          page_views: number | null
          leads: number | null
          booked_calls: number | null
          sales: number | null
          revenue: number | null
          ctr: number | null
          cpc: number | null
          connect_rate: number | null
          booking_rate: number | null
          close_rate: number | null
          opt_in_rate: number | null
          cpl: number | null
          cost_per_booking: number | null
          cost_per_sale: number | null
          roas: number | null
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
          period_from: string
          period_to: string
          period_days: number
          compare_from: string | null
          compare_to: string | null
          compare_days: number | null
          clients_in_scope: number
          report_count: number
          clients_with_data: number
          covered_days: number
          covered_client_days: number
          covered_from: string | null
          covered_to: string | null
          spend: number | null
          impressions: number | null
          clicks: number | null
          page_views: number | null
          leads: number | null
          booked_calls: number | null
          sales: number | null
          revenue: number | null
          ctr: number | null
          cpc: number | null
          connect_rate: number | null
          booking_rate: number | null
          close_rate: number | null
          opt_in_rate: number | null
          cpl: number | null
          cost_per_booking: number | null
          cost_per_sale: number | null
          roas: number | null
          compare_report_count: number | null
          compare_clients_with_data: number | null
          compare_covered_days: number | null
          compare_covered_client_days: number | null
          compare_covered_from: string | null
          compare_covered_to: string | null
          compare_spend: number | null
          compare_impressions: number | null
          compare_clicks: number | null
          compare_page_views: number | null
          compare_leads: number | null
          compare_booked_calls: number | null
          compare_sales: number | null
          compare_revenue: number | null
          compare_ctr: number | null
          compare_cpc: number | null
          compare_connect_rate: number | null
          compare_booking_rate: number | null
          compare_close_rate: number | null
          compare_opt_in_rate: number | null
          compare_cpl: number | null
          compare_cost_per_booking: number | null
          compare_cost_per_sale: number | null
          compare_roas: number | null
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
          day: string
          has_data: boolean
          clients: number | null
          in_pipeline: number | null
          building: number | null
          onboarding: number | null
          ads_live: number | null
          paused: number | null
          churned: number | null
          vsl_recorded: number | null
          stage_counts: Json | null
        }[]
      }
      reactivate_team_member: {
        Args: { target_user_id: string }
        Returns: undefined
      }
      reorder_client_partners: { Args: { ids: string[] }; Returns: undefined }
      reorder_niches: { Args: { ids: string[] }; Returns: undefined }
      set_user_role: {
        Args: {
          requested_role: Database["public"]["Enums"]["user_role"]
          target_user_id: string
        }
        Returns: undefined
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
        "Not started" | "In progress" | "Sent" | "Approved" | "Not approved"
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
      user_role: "admin" | "manager" | "account_manager" | "tech" | "viewer"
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
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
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
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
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
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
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
      user_role: ["admin", "manager", "account_manager", "tech", "viewer"],
    },
  },
} as const
