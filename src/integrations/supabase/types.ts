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
    PostgrestVersion: "14.5"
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
            referencedRelation: "operational_groups"
            referencedColumns: ["id"]
          },
        ]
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
      checklist_template_items: {
        Row: {
          id: string
          is_active: boolean
          is_required: boolean
          item_key: string
          item_order: number
          item_text: string
          operational_stage_key: Database["public"]["Enums"]["operational_stage_key"]
          phase_id: string
          phase_name: string
          phase_number: number
          template_version_id: string
          updated_at: string
        }
        Insert: {
          id?: string
          is_active?: boolean
          is_required?: boolean
          item_key: string
          item_order: number
          item_text: string
          operational_stage_key?: Database["public"]["Enums"]["operational_stage_key"]
          phase_id: string
          phase_name: string
          phase_number: number
          template_version_id: string
          updated_at?: string
        }
        Update: {
          id?: string
          is_active?: boolean
          is_required?: boolean
          item_key?: string
          item_order?: number
          item_text?: string
          operational_stage_key?: Database["public"]["Enums"]["operational_stage_key"]
          phase_id?: string
          phase_name?: string
          phase_number?: number
          template_version_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "checklist_template_items_phase_fkey"
            columns: ["phase_id"]
            isOneToOne: false
            referencedRelation: "checklist_template_phases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "checklist_template_items_version_fkey"
            columns: ["template_version_id"]
            isOneToOne: false
            referencedRelation: "checklist_template_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      checklist_template_phases: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          phase_key: string
          phase_name: string
          phase_order: number
          template_version_id: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          phase_key: string
          phase_name: string
          phase_order: number
          template_version_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          phase_key?: string
          phase_name?: string
          phase_order?: number
          template_version_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "checklist_template_phases_template_version_id_fkey"
            columns: ["template_version_id"]
            isOneToOne: false
            referencedRelation: "checklist_template_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      checklist_template_versions: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          published_at: string | null
          published_by: string | null
          status: Database["public"]["Enums"]["checklist_version_status"]
          template_id: string
          updated_at: string
          version_number: number
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          published_at?: string | null
          published_by?: string | null
          status?: Database["public"]["Enums"]["checklist_version_status"]
          template_id: string
          updated_at?: string
          version_number: number
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          published_at?: string | null
          published_by?: string | null
          status?: Database["public"]["Enums"]["checklist_version_status"]
          template_id?: string
          updated_at?: string
          version_number?: number
        }
        Relationships: [
          {
            foreignKeyName: "checklist_template_versions_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "checklist_template_versions_published_by_fkey"
            columns: ["published_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "checklist_template_versions_template_id_fkey"
            columns: ["template_id"]
            isOneToOne: false
            referencedRelation: "checklist_templates"
            referencedColumns: ["id"]
          },
        ]
      }
      checklist_templates: {
        Row: {
          created_at: string
          created_by: string | null
          description: string | null
          id: string
          name: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          name: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          name?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "checklist_templates_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      client_checklist_items: {
        Row: {
          excluded_at: string | null
          excluded_by: string | null
          client_id: string
          completed_at: string | null
          created_at: string
          id: string
          item_key: string
          notes: string | null
          retired_at: string | null
          status: Database["public"]["Enums"]["checklist_status"]
          template_item_id: string
          template_version_id: string
          updated_at: string
        }
        Insert: {
          excluded_at?: string | null
          excluded_by?: string | null
          client_id: string
          completed_at?: string | null
          created_at?: string
          id?: string
          item_key: string
          notes?: string | null
          retired_at?: string | null
          status?: Database["public"]["Enums"]["checklist_status"]
          template_item_id: string
          template_version_id: string
          updated_at?: string
        }
        Update: {
          excluded_at?: string | null
          excluded_by?: string | null
          client_id?: string
          completed_at?: string | null
          created_at?: string
          id?: string
          item_key?: string
          notes?: string | null
          retired_at?: string | null
          status?: Database["public"]["Enums"]["checklist_status"]
          template_item_id?: string
          template_version_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_checklist_items_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "client_progress"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "client_checklist_items_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_checklist_items_template_item_id_fkey"
            columns: ["template_item_id"]
            isOneToOne: false
            referencedRelation: "checklist_template_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_checklist_items_version_fkey"
            columns: ["template_version_id"]
            isOneToOne: false
            referencedRelation: "checklist_template_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      client_commitments: {
        Row: {
          client_id: string
          created_at: string
          description: string
          due_date: string | null
          id: string
          notes: string | null
          resolved_at: string | null
          status: Database["public"]["Enums"]["commitment_status"]
          updated_at: string
        }
        Insert: {
          client_id: string
          created_at?: string
          description: string
          due_date?: string | null
          id?: string
          notes?: string | null
          resolved_at?: string | null
          status?: Database["public"]["Enums"]["commitment_status"]
          updated_at?: string
        }
        Update: {
          client_id?: string
          created_at?: string
          description?: string
          due_date?: string | null
          id?: string
          notes?: string | null
          resolved_at?: string | null
          status?: Database["public"]["Enums"]["commitment_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_commitments_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "client_progress"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "client_commitments_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      client_product_deliverables: {
        Row: {
          client_product_id: string
          completed_at: string | null
          created_at: string
          deliverable_key: string
          description: string | null
          display_order: number
          group_name: string | null
          id: string
          is_required: boolean
          notes: string | null
          retired_at: string | null
          source_deliverable_id: string
          status: Database["public"]["Enums"]["client_deliverable_status"]
          title: string
          updated_at: string
        }
        Insert: {
          client_product_id: string
          completed_at?: string | null
          created_at?: string
          deliverable_key: string
          description?: string | null
          display_order: number
          group_name?: string | null
          id?: string
          is_required?: boolean
          notes?: string | null
          retired_at?: string | null
          source_deliverable_id: string
          status?: Database["public"]["Enums"]["client_deliverable_status"]
          title: string
          updated_at?: string
        }
        Update: {
          client_product_id?: string
          completed_at?: string | null
          created_at?: string
          deliverable_key?: string
          description?: string | null
          display_order?: number
          group_name?: string | null
          id?: string
          is_required?: boolean
          notes?: string | null
          retired_at?: string | null
          source_deliverable_id?: string
          status?: Database["public"]["Enums"]["client_deliverable_status"]
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_product_deliverables_client_product_id_fkey"
            columns: ["client_product_id"]
            isOneToOne: false
            referencedRelation: "client_products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_product_deliverables_source_deliverable_id_fkey"
            columns: ["source_deliverable_id"]
            isOneToOne: false
            referencedRelation: "product_deliverables"
            referencedColumns: ["id"]
          },
        ]
      }
      client_products: {
        Row: {
          assigned_at: string
          assigned_by: string | null
          client_id: string
          completed_at: string | null
          created_at: string
          id: string
          notes: string | null
          product_code: string
          product_id: string
          product_name: string
          removed_at: string | null
          status: Database["public"]["Enums"]["client_product_status"]
          updated_at: string
        }
        Insert: {
          assigned_at?: string
          assigned_by?: string | null
          client_id: string
          completed_at?: string | null
          created_at?: string
          id?: string
          notes?: string | null
          product_code: string
          product_id: string
          product_name: string
          removed_at?: string | null
          status?: Database["public"]["Enums"]["client_product_status"]
          updated_at?: string
        }
        Update: {
          assigned_at?: string
          assigned_by?: string | null
          client_id?: string
          completed_at?: string | null
          created_at?: string
          id?: string
          notes?: string | null
          product_code?: string
          product_id?: string
          product_name?: string
          removed_at?: string | null
          status?: Database["public"]["Enums"]["client_product_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_products_assigned_by_fkey"
            columns: ["assigned_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_products_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "client_progress"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "client_products_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_products_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      client_setup_checks: {
        Row: {
          checked_at: string | null
          client_id: string
          created_at: string
          id: string
          notes: string | null
          status: Database["public"]["Enums"]["setup_status"]
          step: Database["public"]["Enums"]["setup_step"]
          updated_at: string
        }
        Insert: {
          checked_at?: string | null
          client_id: string
          created_at?: string
          id?: string
          notes?: string | null
          status?: Database["public"]["Enums"]["setup_status"]
          step: Database["public"]["Enums"]["setup_step"]
          updated_at?: string
        }
        Update: {
          checked_at?: string | null
          client_id?: string
          created_at?: string
          id?: string
          notes?: string | null
          status?: Database["public"]["Enums"]["setup_status"]
          step?: Database["public"]["Enums"]["setup_step"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_setup_checks_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      currencies: {
        Row: {
          code: string
          created_at: string
          display_order: number
          is_active: boolean
          name: string
          rate_to_usd: number
          symbol: string | null
          updated_at: string
        }
        Insert: {
          code: string
          created_at?: string
          display_order?: number
          is_active?: boolean
          name: string
          rate_to_usd: number
          symbol?: string | null
          updated_at?: string
        }
        Update: {
          code?: string
          created_at?: string
          display_order?: number
          is_active?: boolean
          name?: string
          rate_to_usd?: number
          symbol?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      client_test_slots: {
        Row: {
          ads_url: string | null
          client_id: string
          created_at: string
          currency: string
          domain_status: Database["public"]["Enums"]["slot_status"]
          full_launch_deadline: string | null
          funnel_deadline: string | null
          funnel_url: string | null
          geo: string | null
          revenue: number | null
          id: string
          images_url: string | null
          product: string | null
          result: Database["public"]["Enums"]["test_result"] | null
          roas: number | null
          slot_number: number
          spend: number | null
          stripe_shopify_status: Database["public"]["Enums"]["slot_status"]
          tech_qa_status: Database["public"]["Enums"]["slot_status"]
          test_started_at: string | null
          updated_at: string
        }
        Insert: {
          ads_url?: string | null
          client_id: string
          created_at?: string
          currency?: string
          domain_status?: Database["public"]["Enums"]["slot_status"]
          full_launch_deadline?: string | null
          funnel_deadline?: string | null
          funnel_url?: string | null
          geo?: string | null
          revenue?: number | null
          id?: string
          images_url?: string | null
          product?: string | null
          result?: Database["public"]["Enums"]["test_result"] | null
          roas?: number | null
          slot_number: number
          spend?: number | null
          stripe_shopify_status?: Database["public"]["Enums"]["slot_status"]
          tech_qa_status?: Database["public"]["Enums"]["slot_status"]
          test_started_at?: string | null
          updated_at?: string
        }
        Update: {
          ads_url?: string | null
          client_id?: string
          created_at?: string
          currency?: string
          domain_status?: Database["public"]["Enums"]["slot_status"]
          full_launch_deadline?: string | null
          funnel_deadline?: string | null
          funnel_url?: string | null
          geo?: string | null
          revenue?: number | null
          id?: string
          images_url?: string | null
          product?: string | null
          result?: Database["public"]["Enums"]["test_result"] | null
          roas?: number | null
          slot_number?: number
          spend?: number | null
          stripe_shopify_status?: Database["public"]["Enums"]["slot_status"]
          tech_qa_status?: Database["public"]["Enums"]["slot_status"]
          test_started_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_test_slots_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "client_progress"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "client_test_slots_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      client_statuses: {
        Row: {
          color: string
          created_at: string
          description: string
          display_order: number
          id: string
          is_active: boolean
          is_default: boolean
          key: string
          legacy_status: Database["public"]["Enums"]["client_status"]
          name: string
          updated_at: string
        }
        Insert: {
          color?: string
          created_at?: string
          description?: string
          display_order?: number
          id?: string
          is_active?: boolean
          is_default?: boolean
          key: string
          legacy_status: Database["public"]["Enums"]["client_status"]
          name: string
          updated_at?: string
        }
        Update: {
          color?: string
          created_at?: string
          description?: string
          display_order?: number
          id?: string
          is_active?: boolean
          is_default?: boolean
          key?: string
          legacy_status?: Database["public"]["Enums"]["client_status"]
          name?: string
          updated_at?: string
        }
        Relationships: []
      }
      clients: {
        Row: {
          ad_account_id: string | null
          ad_account_name: string | null
          action_due_date: string | null
          ads_launched: string | null
          assigned_am_id: string | null
          blocker_notes: string | null
          checklist_template_version_id: string
          created_at: string
          date_joined: string | null
          email: string | null
          funnels_ready: boolean | null
          id: string
          meta_bm_name: string | null
          name: string
          notes: string | null
          next_action: string | null
          operational_updated_at: string | null
          package: Database["public"]["Enums"]["client_package"]
          page_name: string | null
          pixel_id: string | null
          primary_product_code: string | null
          primary_product_id: string | null
          primary_product_name: string | null
          priority: Database["public"]["Enums"]["client_priority"]
          program: Database["public"]["Enums"]["client_program"]
          shopify_link: string | null
          slack_channel: string | null
          slack_channel_id: string | null
          status: Database["public"]["Enums"]["client_status"]
          status_id: string
          store_name: string | null
          updated_at: string
          waiting_on: string | null
        }
        Insert: {
          ad_account_id?: string | null
          ad_account_name?: string | null
          action_due_date?: string | null
          ads_launched?: string | null
          assigned_am_id?: string | null
          blocker_notes?: string | null
          checklist_template_version_id?: string
          created_at?: string
          date_joined?: string | null
          email?: string | null
          funnels_ready?: boolean | null
          id?: string
          meta_bm_name?: string | null
          name: string
          notes?: string | null
          next_action?: string | null
          operational_updated_at?: string | null
          package?: Database["public"]["Enums"]["client_package"]
          page_name?: string | null
          pixel_id?: string | null
          primary_product_code?: string | null
          primary_product_id?: string | null
          primary_product_name?: string | null
          priority?: Database["public"]["Enums"]["client_priority"]
          program?: Database["public"]["Enums"]["client_program"]
          shopify_link?: string | null
          slack_channel?: string | null
          slack_channel_id?: string | null
          status?: Database["public"]["Enums"]["client_status"]
          status_id?: string
          store_name?: string | null
          updated_at?: string
          waiting_on?: string | null
        }
        Update: {
          ad_account_id?: string | null
          ad_account_name?: string | null
          action_due_date?: string | null
          ads_launched?: string | null
          assigned_am_id?: string | null
          blocker_notes?: string | null
          checklist_template_version_id?: string
          created_at?: string
          date_joined?: string | null
          email?: string | null
          funnels_ready?: boolean | null
          id?: string
          meta_bm_name?: string | null
          name?: string
          notes?: string | null
          next_action?: string | null
          operational_updated_at?: string | null
          package?: Database["public"]["Enums"]["client_package"]
          page_name?: string | null
          pixel_id?: string | null
          primary_product_code?: string | null
          primary_product_id?: string | null
          primary_product_name?: string | null
          priority?: Database["public"]["Enums"]["client_priority"]
          program?: Database["public"]["Enums"]["client_program"]
          shopify_link?: string | null
          slack_channel?: string | null
          slack_channel_id?: string | null
          status?: Database["public"]["Enums"]["client_status"]
          status_id?: string
          store_name?: string | null
          updated_at?: string
          waiting_on?: string | null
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
            foreignKeyName: "clients_checklist_template_version_fkey"
            columns: ["checklist_template_version_id"]
            isOneToOne: false
            referencedRelation: "checklist_template_versions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "clients_status_id_fkey"
            columns: ["status_id"]
            isOneToOne: false
            referencedRelation: "client_statuses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "clients_primary_product_id_fkey"
            columns: ["primary_product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      performance_report_campaigns: {
        Row: {
          atc: number | null
          campaign_name: string
          connect_rate: number | null
          created_at: string
          ctr: number | null
          ic: number | null
          id: string
          purchases: number | null
          report_id: string
          revenue: number | null
          roas: number | null
          spend: number | null
        }
        Insert: {
          atc?: number | null
          campaign_name: string
          connect_rate?: number | null
          created_at?: string
          ctr?: number | null
          ic?: number | null
          id?: string
          purchases?: number | null
          report_id: string
          revenue?: number | null
          roas?: number | null
          spend?: number | null
        }
        Update: {
          atc?: number | null
          campaign_name?: string
          connect_rate?: number | null
          created_at?: string
          ctr?: number | null
          ic?: number | null
          id?: string
          purchases?: number | null
          report_id?: string
          revenue?: number | null
          roas?: number | null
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
          atc: number | null
          client_id: string
          connect_rate: number | null
          created_at: string
          ctr: number | null
          ic: number | null
          id: string
          notes: string | null
          period: string
          period_end: string
          purchases: number | null
          revenue: number | null
          roas: number | null
          spend: number | null
          updated_at: string
        }
        Insert: {
          atc?: number | null
          client_id: string
          connect_rate?: number | null
          created_at?: string
          ctr?: number | null
          ic?: number | null
          id?: string
          notes?: string | null
          period: string
          period_end: string
          purchases?: number | null
          revenue?: number | null
          roas?: number | null
          spend?: number | null
          updated_at?: string
        }
        Update: {
          atc?: number | null
          client_id?: string
          connect_rate?: number | null
          created_at?: string
          ctr?: number | null
          ic?: number | null
          id?: string
          notes?: string | null
          period?: string
          period_end?: string
          purchases?: number | null
          revenue?: number | null
          roas?: number | null
          spend?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "performance_reports_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "client_progress"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "performance_reports_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      product_deliverables: {
        Row: {
          created_at: string
          description: string | null
          deliverable_key: string
          display_order: number
          group_name: string | null
          id: string
          is_active: boolean
          is_required: boolean
          product_id: string
          title: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          description?: string | null
          deliverable_key: string
          display_order: number
          group_name?: string | null
          id?: string
          is_active?: boolean
          is_required?: boolean
          product_id: string
          title: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          deliverable_key?: string
          display_order?: number
          group_name?: string | null
          id?: string
          is_active?: boolean
          is_required?: boolean
          product_id?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_deliverables_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          code: string
          commercial_notes: string | null
          created_at: string
          created_by: string | null
          description: string | null
          id: string
          name: string
          operational_notes: string | null
          status: Database["public"]["Enums"]["catalog_product_status"]
          updated_at: string
        }
        Insert: {
          code: string
          commercial_notes?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          name: string
          operational_notes?: string | null
          status?: Database["public"]["Enums"]["catalog_product_status"]
          updated_at?: string
        }
        Update: {
          code?: string
          commercial_notes?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          name?: string
          operational_notes?: string | null
          status?: Database["public"]["Enums"]["catalog_product_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "products_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      reporting_geos: {
        Row: {
          code: string
          created_at: string
          is_active: boolean
          name: string
          sort_order: number
          updated_at: string
        }
        Insert: {
          code: string
          created_at?: string
          is_active?: boolean
          name: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          code?: string
          created_at?: string
          is_active?: boolean
          name?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      pricing_assumptions: {
        Row: {
          id: string
          margin_floor: number
          payment_fee_pct: number
          refund_rate_pct: number
          target_roas: number
          updated_at: string
        }
        Insert: {
          id?: string
          margin_floor?: number
          payment_fee_pct?: number
          refund_rate_pct?: number
          target_roas?: number
          updated_at?: string
        }
        Update: {
          id?: string
          margin_floor?: number
          payment_fee_pct?: number
          refund_rate_pct?: number
          target_roas?: number
          updated_at?: string
        }
        Relationships: []
      }
      product_pricing_checks: {
        Row: {
          actual_revenue_local: number | null
          actual_revenue_usd: number | null
          ad_spend: number | null
          client_id: string
          cogs: number | null
          created_at: string
          currency: string
          id: string
          notes: string | null
          orders: number | null
          other_costs: number | null
          price_local: number
          product: string
          refunds_actual: number | null
          shipping: number | null
          updated_at: string
        }
        Insert: {
          actual_revenue_local?: number | null
          actual_revenue_usd?: number | null
          ad_spend?: number | null
          client_id: string
          cogs?: number | null
          created_at?: string
          currency?: string
          id?: string
          notes?: string | null
          orders?: number | null
          other_costs?: number | null
          price_local: number
          product: string
          refunds_actual?: number | null
          shipping?: number | null
          updated_at?: string
        }
        Update: {
          actual_revenue_local?: number | null
          actual_revenue_usd?: number | null
          ad_spend?: number | null
          client_id?: string
          cogs?: number | null
          created_at?: string
          currency?: string
          id?: string
          notes?: string | null
          orders?: number | null
          other_costs?: number | null
          price_local?: number
          product?: string
          refunds_actual?: number | null
          shipping?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_pricing_checks_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "client_progress"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "product_pricing_checks_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string
          deactivated_at: string | null
          email: string | null
          full_name: string | null
          id: string
          is_active: boolean
          is_manager: boolean
          role: Database["public"]["Enums"]["user_role"]
        }
        Insert: {
          created_at?: string
          deactivated_at?: string | null
          email?: string | null
          full_name?: string | null
          id: string
          is_active?: boolean
          is_manager?: boolean
          role?: Database["public"]["Enums"]["user_role"]
        }
        Update: {
          created_at?: string
          deactivated_at?: string | null
          email?: string | null
          full_name?: string | null
          id?: string
          is_active?: boolean
          is_manager?: boolean
          role?: Database["public"]["Enums"]["user_role"]
        }
        Relationships: []
      }
    }
    Views: {
      am_operation_overview: {
        Row: {
          am_id: string | null
          checklist_done: number | null
          checklist_total: number | null
          clients: number | null
          clients_below_roas: number | null
          clients_critical: number | null
          clients_high: number | null
          clients_live: number | null
          clients_no_report: number | null
          clients_onboarding: number | null
          clients_sleeping: number | null
          clients_stale: number | null
          clients_start: number | null
          clients_zero_tests: number | null
          due_soon_slots: number | null
          fully_launched: number | null
          funnels_shipped: number | null
          open_commitments: number | null
          overdue_commitments: number | null
          overdue_slots: number | null
          revenue_est: number | null
          spend: number | null
          stuck_in_qa: number | null
          tests_running: number | null
        }
        Relationships: []
      }
      client_progress: {
        Row: {
          client_id: string | null
          current_phase: number | null
          done_count: number | null
          last_checklist_update: string | null
          total_count: number | null
        }
        Relationships: []
      }
      client_performance_month_to_date: {
        Row: {
          atc: number | null
          client_id: string | null
          connect_rate: number | null
          covered_days: number | null
          covered_from: string | null
          covered_to: string | null
          ctr: number | null
          ic: number | null
          previous_covered_days: number | null
          previous_revenue: number | null
          previous_roas: number | null
          previous_spend: number | null
          previous_window_end: string | null
          previous_window_start: string | null
          purchases: number | null
          report_count: number | null
          revenue: number | null
          roas: number | null
          spend: number | null
          window_end: string | null
          window_start: string | null
        }
        Relationships: []
      }
      client_risk_overview: {
        Row: {
          is_inactive: boolean | null
          last_launch_date: string | null
          next_launch_deadline: string | null
          action_due_date: string | null
          action_overdue: boolean | null
          assigned_am_id: string | null
          blocker_notes: string | null
          checklist_done: number | null
          checklist_template_version_id: string | null
          checklist_total: number | null
          client_id: string | null
          current_phase: number | null
          current_phase_key: string | null
          current_phase_name: string | null
          current_phase_order: number | null
          current_checklist_item: string | null
          current_operational_stage_key: Database["public"]["Enums"]["operational_stage_key"] | null
          days_since_movement: number | null
          due_soon_slots: number | null
          fully_launched: number | null
          funnels_shipped: number | null
          latest_period: string | null
          latest_period_end: string | null
          latest_revenue: number | null
          latest_roas: number | null
          latest_spend: number | null
          name: string | null
          next_action: string | null
          open_commitments: number | null
          operational_stage: string | null
          operational_updated_at: string | null
          overdue_commitments: number | null
          overdue_slots: number | null
          priority: Database["public"]["Enums"]["client_priority"] | null
          products_filled: number | null
          risk_score: number | null
          status: Database["public"]["Enums"]["client_status"] | null
          status_id: string | null
          stuck_in_qa: number | null
          waiting_on: string | null
        }
        Relationships: []
      }
      client_setup_summary: {
        Row: {
          ad_account: Database["public"]["Enums"]["setup_status"] | null
          business_manager: Database["public"]["Enums"]["setup_status"] | null
          capi: Database["public"]["Enums"]["setup_status"] | null
          client_id: string | null
          domain: Database["public"]["Enums"]["setup_status"] | null
          facebook_page: Database["public"]["Enums"]["setup_status"] | null
          pixel: Database["public"]["Enums"]["setup_status"] | null
          shopify: Database["public"]["Enums"]["setup_status"] | null
          slack: Database["public"]["Enums"]["setup_status"] | null
          steps_issue: number | null
          steps_ok: number | null
          steps_pending: number | null
          stripe: Database["public"]["Enums"]["setup_status"] | null
          tracking_e2e: Database["public"]["Enums"]["setup_status"] | null
        }
        Relationships: []
      }
      client_test_slot_summary: {
        Row: {
          last_launch_date: string | null
          next_launch_deadline: string | null
          client_id: string | null
          fully_launched: number | null
          funnels_due_soon: number | null
          funnels_shipped: number | null
          launches_due_soon: number | null
          overdue_funnels: number | null
          overdue_launches: number | null
          overdue_slots: number | null
          products_filled: number | null
          slots_due_soon: number | null
          stuck_in_qa: number | null
        }
        Relationships: []
      }
      operational_group_portfolio: {
        Row: {
          client_id: string | null
          group_id: string | null
          group_name: string | null
          leader_id: string | null
          member_id: string | null
          parent_group_id: string | null
        }
        Relationships: []
      }
    }
    Functions: {
      assign_product_to_client: {
        Args: { target_client_id: string; target_product_id: string }
        Returns: string
      }
      can_update_client_product: {
        Args: { target_client_product_id: string }
        Returns: boolean
      }
      create_checklist_draft: {
        Args: { target_template_id?: string | null }
        Returns: string
      }
      delete_product_deliverable: {
        Args: { target_deliverable_id: string }
        Returns: Json
      }
      import_clients: {
        Args: { batch: Json }
        Returns: {
          client_id: string | null
          client_name: string
          outcome: string
          slack_channel_id: string
          source_row: number
        }[]
      }
      is_manager: { Args: never; Returns: boolean }
      move_checklist_draft_item: {
        Args: { move_direction: number; target_item_id: string }
        Returns: undefined
      }
      move_checklist_draft_phase: {
        Args: { move_direction: number; target_phase_id: string }
        Returns: undefined
      }
      offboard_team_member: {
        Args: { reassign_to_id?: string | null; target_user_id: string }
        Returns: number
      }
      publish_checklist_draft: {
        Args: { target_version_id: string }
        Returns: Json
      }
      repair_published_client_checklists: {
        Args: never
        Returns: Json
      }
      reactivate_team_member: {
        Args: { target_user_id: string }
        Returns: undefined
      }
      set_client_product_status: {
        Args: {
          requested_status: Database["public"]["Enums"]["client_product_status"]
          target_client_product_id: string
        }
        Returns: undefined
      }
      set_account_manager_role: {
        Args: { make_manager: boolean; target_user_id: string }
        Returns: undefined
      }
      set_user_role: {
        Args: {
          requested_role: Database["public"]["Enums"]["user_role"]
          target_user_id: string
        }
        Returns: undefined
      }
    }
    Enums: {
      catalog_product_status: "active" | "archived"
      checklist_status: "Pendente" | "Feito"
      checklist_version_status: "draft" | "published" | "archived"
      client_deliverable_status: "pending" | "done"
      client_package: "VIP" | "Accelerator" | "Incubator" | "Launchpad"
      client_priority: "Critical" | "High" | "Medium" | "Low"
      client_product_status: "active" | "completed" | "removed"
      client_program: "Old DFY" | "AI Agents"
      client_status: "Start" | "Onboarding" | "Live" | "Sleeping"
      commitment_status: "New Handoff" | "In Progress" | "Live" | "Closed"
      operational_stage_key:
        | "pending_access"
        | "product_definition"
        | "page_building"
        | "technical_qa"
        | "creative_production"
        | "campaign_setup"
        | "ready_to_launch"
        | "launch_verification"
        | "needs_review"
      user_role: "admin" | "manager" | "account_manager" | "tech"
      setup_status: "Pending" | "OK" | "Issue"
      setup_step:
        | "shopify"
        | "domain"
        | "stripe"
        | "ad_account"
        | "business_manager"
        | "pixel"
        | "capi"
        | "facebook_page"
        | "slack"
        | "tracking_e2e"
      slot_status: "Not started" | "In progress" | "Done"
      test_result: "Winner" | "Loser" | "Retest"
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
      catalog_product_status: ["active", "archived"],
      checklist_status: ["Pendente", "Feito"],
      checklist_version_status: ["draft", "published", "archived"],
      client_deliverable_status: ["pending", "done"],
      client_package: ["VIP", "Accelerator", "Incubator", "Launchpad"],
      client_priority: ["Critical", "High", "Medium", "Low"],
      client_product_status: ["active", "completed", "removed"],
      client_program: ["Old DFY", "AI Agents"],
      client_status: ["Start", "Onboarding", "Live", "Sleeping"],
      commitment_status: ["New Handoff", "In Progress", "Live", "Closed"],
      operational_stage_key: [
        "pending_access",
        "product_definition",
        "page_building",
        "technical_qa",
        "creative_production",
        "campaign_setup",
        "ready_to_launch",
        "launch_verification",
        "needs_review",
      ],
      user_role: ["admin", "manager", "account_manager", "tech"],
      setup_status: ["Pending", "OK", "Issue"],
      setup_step: [
        "shopify",
        "domain",
        "stripe",
        "ad_account",
        "business_manager",
        "pixel",
        "capi",
        "facebook_page",
        "slack",
        "tracking_e2e",
      ],
      slot_status: ["Not started", "In progress", "Done"],
      test_result: ["Winner", "Loser", "Retest"],
    },
  },
} as const
