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
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      ai_conversation_logs: {
        Row: {
          citations_json: string
          created_at: string
          id: number
          query_text: string
          response_text: string
          user_id: number | null
          user_role: string
        }
        ComputedFields: never
        Insert: {
          citations_json?: string
          created_at?: string
          id?: number
          query_text: string
          response_text: string
          user_id?: number | null
          user_role: string
        }
        Update: {
          citations_json?: string
          created_at?: string
          id?: number
          query_text?: string
          response_text?: string
          user_id?: number | null
          user_role?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_conversation_logs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_conversation_logs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "v_team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_logs: {
        Row: {
          action: string
          created_at: string
          details: string
          entity_id: string
          entity_type: string
          id: number
          user_email: string
          user_id: number | null
        }
        ComputedFields: never
        Insert: {
          action: string
          created_at?: string
          details: string
          entity_id: string
          entity_type: string
          id?: number
          user_email: string
          user_id?: number | null
        }
        Update: {
          action?: string
          created_at?: string
          details?: string
          entity_id?: string
          entity_type?: string
          id?: number
          user_email?: string
          user_id?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "audit_logs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "audit_logs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "v_team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      bom_items: {
        Row: {
          allocated_qty: number
          id: number
          is_synthetic: boolean
          issued_qty: number
          material_id: number
          production_order_id: number
          required_qty: number
        }
        ComputedFields: never
        Insert: {
          allocated_qty?: number
          id?: number
          is_synthetic?: boolean
          issued_qty?: number
          material_id: number
          production_order_id: number
          required_qty: number
        }
        Update: {
          allocated_qty?: number
          id?: number
          is_synthetic?: boolean
          issued_qty?: number
          material_id?: number
          production_order_id?: number
          required_qty?: number
        }
        Relationships: [
          {
            foreignKeyName: "bom_items_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bom_items_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "v_materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bom_items_production_order_id_fkey"
            columns: ["production_order_id"]
            isOneToOne: false
            referencedRelation: "production_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bom_items_production_order_id_fkey"
            columns: ["production_order_id"]
            isOneToOne: false
            referencedRelation: "v_production_orders"
            referencedColumns: ["id"]
          },
        ]
      }
      buyer_restrictions: {
        Row: {
          buyer_name: string
          created_at: string
          id: number
          is_synthetic: boolean
          material_id: number | null
          notes: string
          rule_type: string
          rule_value: string
        }
        ComputedFields: never
        Insert: {
          buyer_name: string
          created_at?: string
          id?: number
          is_synthetic?: boolean
          material_id?: number | null
          notes?: string
          rule_type: string
          rule_value: string
        }
        Update: {
          buyer_name?: string
          created_at?: string
          id?: number
          is_synthetic?: boolean
          material_id?: number | null
          notes?: string
          rule_type?: string
          rule_value?: string
        }
        Relationships: [
          {
            foreignKeyName: "buyer_restrictions_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "buyer_restrictions_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "v_materials"
            referencedColumns: ["id"]
          },
        ]
      }
      dataset_baselines: {
        Row: {
          captured_at: string
          load_order: number
          rows: NonNullable<Json>
          table_name: string
        }
        ComputedFields: never
        Insert: {
          captured_at?: string
          load_order: number
          rows: NonNullable<Json>
          table_name: string
        }
        Update: {
          captured_at?: string
          load_order?: number
          rows?: NonNullable<Json>
          table_name?: string
        }
        Relationships: []
      }
      demand_forecasts: {
        Row: {
          forecast_qty: number
          generated_at: string
          id: number
          lower_bound: number
          material_id: number
          model_name: string
          model_version: string
          period_ym: string
          run_id: number | null
          upper_bound: number
          wape_score: number
        }
        ComputedFields: never
        Insert: {
          forecast_qty: number
          generated_at?: string
          id?: number
          lower_bound: number
          material_id: number
          model_name: string
          model_version: string
          period_ym: string
          run_id?: number | null
          upper_bound: number
          wape_score: number
        }
        Update: {
          forecast_qty?: number
          generated_at?: string
          id?: number
          lower_bound?: number
          material_id?: number
          model_name?: string
          model_version?: string
          period_ym?: string
          run_id?: number | null
          upper_bound?: number
          wape_score?: number
        }
        Relationships: [
          {
            foreignKeyName: "demand_forecasts_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demand_forecasts_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "v_materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demand_forecasts_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "engine_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demand_forecasts_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "v_engine_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      engine_runs: {
        Row: {
          created_at: string
          created_by: number | null
          engine_kind: string
          engine_name: string
          engine_version: string
          id: number
          material_count: number
          metrics_json: string
          params_json: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: number | null
          engine_kind: string
          engine_name: string
          engine_version: string
          id?: number
          material_count?: number
          metrics_json?: string
          params_json?: string
        }
        Update: {
          created_at?: string
          created_by?: number | null
          engine_kind?: string
          engine_name?: string
          engine_version?: string
          id?: number
          material_count?: number
          metrics_json?: string
          params_json?: string
        }
        Relationships: [
          {
            foreignKeyName: "engine_runs_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "engine_runs_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "v_team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      financial_records: {
        Row: {
          amount: number
          description: string
          id: number
          is_realized: boolean
          material_id: number | null
          record_type: string
          recorded_at: string
          reference_id: number | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          description: string
          id?: number
          is_realized?: boolean
          material_id?: number | null
          record_type: string
          recorded_at?: string
          reference_id?: number | null
        }
        Update: {
          amount?: number
          description?: string
          id?: number
          is_realized?: boolean
          material_id?: number | null
          record_type?: string
          recorded_at?: string
          reference_id?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "financial_records_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "financial_records_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "v_materials"
            referencedColumns: ["id"]
          },
        ]
      }
      import_id_map: {
        Row: {
          entity: string
          external_id: string
          internal_id: number
        }
        ComputedFields: never
        Insert: {
          entity: string
          external_id: string
          internal_id: number
        }
        Update: {
          entity?: string
          external_id?: string
          internal_id?: number
        }
        Relationships: []
      }
      import_staging: {
        Row: {
          created_at: string
          dataset: string
          entity: string
          id: number
          rows: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          dataset: string
          entity: string
          id?: number
          rows: NonNullable<Json>
        }
        Update: {
          created_at?: string
          dataset?: string
          entity?: string
          id?: number
          rows?: NonNullable<Json>
        }
        Relationships: []
      }
      inventory_balances: {
        Row: {
          available_qty: number
          batch_number: string
          created_at: string
          id: number
          material_id: number
          reserved_qty: number
          source: string
          unit_cost: number
          uom: string
          updated_at: string
          warehouse_id: number
        }
        ComputedFields: never
        Insert: {
          available_qty?: number
          batch_number: string
          created_at?: string
          id?: number
          material_id: number
          reserved_qty?: number
          source?: string
          unit_cost?: number
          uom: string
          updated_at?: string
          warehouse_id: number
        }
        Update: {
          available_qty?: number
          batch_number?: string
          created_at?: string
          id?: number
          material_id?: number
          reserved_qty?: number
          source?: string
          unit_cost?: number
          uom?: string
          updated_at?: string
          warehouse_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "inventory_balances_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_balances_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "v_materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_balances_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "v_warehouses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_balances_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_risk_assessments: {
        Row: {
          assessed_at: string
          details_json: string
          explanation: string
          id: number
          material_id: number
          model_version: string
          risk_category: string
          risk_score: number
          run_id: number | null
        }
        ComputedFields: never
        Insert: {
          assessed_at?: string
          details_json?: string
          explanation: string
          id?: number
          material_id: number
          model_version: string
          risk_category: string
          risk_score: number
          run_id?: number | null
        }
        Update: {
          assessed_at?: string
          details_json?: string
          explanation?: string
          id?: number
          material_id?: number
          model_version?: string
          risk_category?: string
          risk_score?: number
          run_id?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "inventory_risk_assessments_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_risk_assessments_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "v_materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_risk_assessments_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "engine_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_risk_assessments_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "v_engine_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_snapshots: {
        Row: {
          closing_qty: number
          consumed_qty: number
          id: number
          is_synthetic: boolean
          material_id: number
          period_ym: string
          received_qty: number
          snapshot_value: number
          warehouse_id: number
        }
        ComputedFields: never
        Insert: {
          closing_qty: number
          consumed_qty: number
          id?: number
          is_synthetic?: boolean
          material_id: number
          period_ym: string
          received_qty: number
          snapshot_value: number
          warehouse_id: number
        }
        Update: {
          closing_qty?: number
          consumed_qty?: number
          id?: number
          is_synthetic?: boolean
          material_id?: number
          period_ym?: string
          received_qty?: number
          snapshot_value?: number
          warehouse_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "inventory_snapshots_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_snapshots_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "v_materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_snapshots_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "v_warehouses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_snapshots_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      material_categories: {
        Row: {
          description: string
          id: number
          name: string
        }
        ComputedFields: never
        Insert: {
          description: string
          id?: number
          name: string
        }
        Update: {
          description?: string
          id?: number
          name?: string
        }
        Relationships: []
      }
      material_compatibility: {
        Row: {
          candidate_material_id: number
          created_at: string
          decided_at: string | null
          decision_reason: string
          id: number
          is_synthetic: boolean
          notes: string
          production_order_code: string | null
          qc_status: string
          required_qty: number | null
          reviewed_by: number | null
          similarity_score: number
          source_material_id: number
          submitted_by: number | null
        }
        ComputedFields: never
        Insert: {
          candidate_material_id: number
          created_at?: string
          decided_at?: string | null
          decision_reason?: string
          id?: number
          is_synthetic?: boolean
          notes?: string
          production_order_code?: string | null
          qc_status: string
          required_qty?: number | null
          reviewed_by?: number | null
          similarity_score: number
          source_material_id: number
          submitted_by?: number | null
        }
        Update: {
          candidate_material_id?: number
          created_at?: string
          decided_at?: string | null
          decision_reason?: string
          id?: number
          is_synthetic?: boolean
          notes?: string
          production_order_code?: string | null
          qc_status?: string
          required_qty?: number | null
          reviewed_by?: number | null
          similarity_score?: number
          source_material_id?: number
          submitted_by?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "material_compatibility_candidate_material_id_fkey"
            columns: ["candidate_material_id"]
            isOneToOne: false
            referencedRelation: "materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "material_compatibility_candidate_material_id_fkey"
            columns: ["candidate_material_id"]
            isOneToOne: false
            referencedRelation: "v_materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "material_compatibility_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "material_compatibility_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "v_team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "material_compatibility_source_material_id_fkey"
            columns: ["source_material_id"]
            isOneToOne: false
            referencedRelation: "materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "material_compatibility_source_material_id_fkey"
            columns: ["source_material_id"]
            isOneToOne: false
            referencedRelation: "v_materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "material_compatibility_submitted_by_fkey"
            columns: ["submitted_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "material_compatibility_submitted_by_fkey"
            columns: ["submitted_by"]
            isOneToOne: false
            referencedRelation: "v_team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      materials: {
        Row: {
          available_qty: number
          batch_number: string
          category_id: number
          color: string
          color_family: string
          color_fastness_rating: number | null
          composition: string
          composition_json: Json | null
          construction: string
          gsm: number
          id: number
          is_synthetic: boolean
          last_movement_date: string
          lead_time_days: number
          material_type: string
          min_stock_level: number
          name: string
          purchase_date: string
          purchase_price: number
          quality_grade: string
          reserved_qty: number
          seasonal_peak_months: string
          shelf_life_days: number | null
          shrinkage_pct: number | null
          sku: string
          supplier_id: number
          uom: string
          updated_at: string
          warehouse_id: number
          width_inches: number
        }
        ComputedFields: never
        Insert: {
          available_qty?: number
          batch_number: string
          category_id: number
          color: string
          color_family: string
          color_fastness_rating?: number | null
          composition: string
          composition_json?: Json | null
          construction: string
          gsm?: number
          id?: number
          is_synthetic?: boolean
          last_movement_date: string
          lead_time_days?: number
          material_type: string
          min_stock_level?: number
          name: string
          purchase_date: string
          purchase_price: number
          quality_grade: string
          reserved_qty?: number
          seasonal_peak_months?: string
          shelf_life_days?: number | null
          shrinkage_pct?: number | null
          sku: string
          supplier_id: number
          uom: string
          updated_at?: string
          warehouse_id: number
          width_inches?: number
        }
        Update: {
          available_qty?: number
          batch_number?: string
          category_id?: number
          color?: string
          color_family?: string
          color_fastness_rating?: number | null
          composition?: string
          composition_json?: Json | null
          construction?: string
          gsm?: number
          id?: number
          is_synthetic?: boolean
          last_movement_date?: string
          lead_time_days?: number
          material_type?: string
          min_stock_level?: number
          name?: string
          purchase_date?: string
          purchase_price?: number
          quality_grade?: string
          reserved_qty?: number
          seasonal_peak_months?: string
          shelf_life_days?: number | null
          shrinkage_pct?: number | null
          sku?: string
          supplier_id?: number
          uom?: string
          updated_at?: string
          warehouse_id?: number
          width_inches?: number
        }
        Relationships: [
          {
            foreignKeyName: "materials_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "material_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "materials_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "suppliers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "materials_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "v_warehouses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "materials_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          alert_key: string | null
          created_at: string
          id: number
          is_read: boolean
          material_id: number | null
          message: string
          severity: string
          title: string
        }
        ComputedFields: never
        Insert: {
          alert_key?: string | null
          created_at?: string
          id?: number
          is_read?: boolean
          material_id?: number | null
          message: string
          severity: string
          title: string
        }
        Update: {
          alert_key?: string | null
          created_at?: string
          id?: number
          is_read?: boolean
          material_id?: number | null
          message?: string
          severity?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "v_materials"
            referencedColumns: ["id"]
          },
        ]
      }
      opening_balances: {
        Row: {
          balance_date: string
          batch_number: string
          created_at: string
          id: number
          material_id: number
          opening_qty: number
          source: string
          unit_cost: number
          warehouse_id: number
        }
        ComputedFields: never
        Insert: {
          balance_date: string
          batch_number: string
          created_at?: string
          id?: number
          material_id: number
          opening_qty: number
          source?: string
          unit_cost?: number
          warehouse_id: number
        }
        Update: {
          balance_date?: string
          batch_number?: string
          created_at?: string
          id?: number
          material_id?: number
          opening_qty?: number
          source?: string
          unit_cost?: number
          warehouse_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "opening_balances_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "opening_balances_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "v_materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "opening_balances_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "v_warehouses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "opening_balances_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      production_orders: {
        Row: {
          buyer_name: string
          created_at: string
          due_date: string
          id: number
          is_synthetic: boolean
          order_code: string
          status: string
          style_name: string
          target_qty: number
          warehouse_id: number
        }
        ComputedFields: never
        Insert: {
          buyer_name: string
          created_at?: string
          due_date: string
          id?: number
          is_synthetic?: boolean
          order_code: string
          status: string
          style_name: string
          target_qty: number
          warehouse_id: number
        }
        Update: {
          buyer_name?: string
          created_at?: string
          due_date?: string
          id?: number
          is_synthetic?: boolean
          order_code?: string
          status?: string
          style_name?: string
          target_qty?: number
          warehouse_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "production_orders_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "v_warehouses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_orders_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      purchase_order_items: {
        Row: {
          id: number
          is_synthetic: boolean
          material_id: number
          ordered_qty: number
          purchase_order_id: number
          received_qty: number
          unit_price: number
        }
        ComputedFields: never
        Insert: {
          id?: number
          is_synthetic?: boolean
          material_id: number
          ordered_qty: number
          purchase_order_id: number
          received_qty?: number
          unit_price: number
        }
        Update: {
          id?: number
          is_synthetic?: boolean
          material_id?: number
          ordered_qty?: number
          purchase_order_id?: number
          received_qty?: number
          unit_price?: number
        }
        Relationships: [
          {
            foreignKeyName: "purchase_order_items_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_order_items_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "v_materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_order_items_purchase_order_id_fkey"
            columns: ["purchase_order_id"]
            isOneToOne: false
            referencedRelation: "purchase_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_order_items_purchase_order_id_fkey"
            columns: ["purchase_order_id"]
            isOneToOne: false
            referencedRelation: "v_purchase_orders"
            referencedColumns: ["id"]
          },
        ]
      }
      purchase_orders: {
        Row: {
          approved_by: number | null
          created_at: string
          created_by: number | null
          expected_delivery_date: string
          id: number
          is_synthetic: boolean
          notes: string
          order_date: string | null
          po_number: string
          received_date: string | null
          status: string
          supplier_id: number
          total_amount: number
          warehouse_id: number
        }
        ComputedFields: never
        Insert: {
          approved_by?: number | null
          created_at?: string
          created_by?: number | null
          expected_delivery_date: string
          id?: number
          is_synthetic?: boolean
          notes?: string
          order_date?: string | null
          po_number: string
          received_date?: string | null
          status: string
          supplier_id: number
          total_amount?: number
          warehouse_id: number
        }
        Update: {
          approved_by?: number | null
          created_at?: string
          created_by?: number | null
          expected_delivery_date?: string
          id?: number
          is_synthetic?: boolean
          notes?: string
          order_date?: string | null
          po_number?: string
          received_date?: string | null
          status?: string
          supplier_id?: number
          total_amount?: number
          warehouse_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "purchase_orders_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_orders_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "v_team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_orders_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_orders_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "v_team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_orders_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "suppliers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_orders_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "v_warehouses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_orders_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      recovery_actions: {
        Row: {
          action_type: string
          actual_recovered_qty: number
          executed_at: string
          executed_by: number | null
          id: number
          is_synthetic: boolean
          outcome_notes: string
          realized_net_value: number
          recommendation_id: number
        }
        ComputedFields: never
        Insert: {
          action_type: string
          actual_recovered_qty: number
          executed_at?: string
          executed_by?: number | null
          id?: number
          is_synthetic?: boolean
          outcome_notes?: string
          realized_net_value: number
          recommendation_id: number
        }
        Update: {
          action_type?: string
          actual_recovered_qty?: number
          executed_at?: string
          executed_by?: number | null
          id?: number
          is_synthetic?: boolean
          outcome_notes?: string
          realized_net_value?: number
          recommendation_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "recovery_actions_executed_by_fkey"
            columns: ["executed_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recovery_actions_executed_by_fkey"
            columns: ["executed_by"]
            isOneToOne: false
            referencedRelation: "v_team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recovery_actions_recommendation_id_fkey"
            columns: ["recommendation_id"]
            isOneToOne: false
            referencedRelation: "recovery_recommendations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recovery_actions_recommendation_id_fkey"
            columns: ["recommendation_id"]
            isOneToOne: false
            referencedRelation: "v_recovery_recommendations"
            referencedColumns: ["id"]
          },
        ]
      }
      recovery_assumptions: {
        Row: {
          key: string
          label: string
          sort_order: number
          unit: string
          updated_at: string
          updated_by: number | null
          value: number
        }
        ComputedFields: never
        Insert: {
          key: string
          label: string
          sort_order?: number
          unit: string
          updated_at?: string
          updated_by?: number | null
          value: number
        }
        Update: {
          key?: string
          label?: string
          sort_order?: number
          unit?: string
          updated_at?: string
          updated_by?: number | null
          value?: number
        }
        Relationships: [
          {
            foreignKeyName: "recovery_assumptions_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recovery_assumptions_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "v_team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      recovery_recommendations: {
        Row: {
          approval_status: string
          approved_by: number | null
          assumption_settings_json: string
          assumptions_json: string
          created_at: string
          estimated_costs: number
          gross_estimated_value: number
          id: number
          is_synthetic: boolean
          material_id: number
          net_estimated_value: number
          notes: string
          recoverable_qty: number
          strategy: string
          target_material_id: number | null
          target_reference: string | null
          updated_at: string
          value_type: string
        }
        ComputedFields: never
        Insert: {
          approval_status?: string
          approved_by?: number | null
          assumption_settings_json?: string
          assumptions_json: string
          created_at?: string
          estimated_costs: number
          gross_estimated_value: number
          id?: number
          is_synthetic?: boolean
          material_id: number
          net_estimated_value: number
          notes?: string
          recoverable_qty: number
          strategy: string
          target_material_id?: number | null
          target_reference?: string | null
          updated_at?: string
          value_type: string
        }
        Update: {
          approval_status?: string
          approved_by?: number | null
          assumption_settings_json?: string
          assumptions_json?: string
          created_at?: string
          estimated_costs?: number
          gross_estimated_value?: number
          id?: number
          is_synthetic?: boolean
          material_id?: number
          net_estimated_value?: number
          notes?: string
          recoverable_qty?: number
          strategy?: string
          target_material_id?: number | null
          target_reference?: string | null
          updated_at?: string
          value_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "recovery_recommendations_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recovery_recommendations_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "v_team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recovery_recommendations_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recovery_recommendations_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "v_materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recovery_recommendations_target_material_id_fkey"
            columns: ["target_material_id"]
            isOneToOne: false
            referencedRelation: "materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recovery_recommendations_target_material_id_fkey"
            columns: ["target_material_id"]
            isOneToOne: false
            referencedRelation: "v_materials"
            referencedColumns: ["id"]
          },
        ]
      }
      roles: {
        Row: {
          description: string
          id: number
          name: Database["public"]["Enums"]["app_role"]
          permissions_json: string
        }
        ComputedFields: never
        Insert: {
          description: string
          id?: number
          name: Database["public"]["Enums"]["app_role"]
          permissions_json: string
        }
        Update: {
          description?: string
          id?: number
          name?: Database["public"]["Enums"]["app_role"]
          permissions_json?: string
        }
        Relationships: []
      }
      stock_movements: {
        Row: {
          after_qty: number | null
          batch_number: string
          before_qty: number | null
          created_at: string
          id: number
          is_synthetic: boolean
          material_id: number
          movement_date: string
          movement_type: string
          notes: string
          performed_by: number | null
          production_order_id: number | null
          purchase_order_id: number | null
          quantity: number
          reference_code: string
          warehouse_id: number
        }
        ComputedFields: never
        Insert: {
          after_qty?: number | null
          batch_number: string
          before_qty?: number | null
          created_at?: string
          id?: number
          is_synthetic?: boolean
          material_id: number
          movement_date: string
          movement_type: string
          notes?: string
          performed_by?: number | null
          production_order_id?: number | null
          purchase_order_id?: number | null
          quantity: number
          reference_code: string
          warehouse_id: number
        }
        Update: {
          after_qty?: number | null
          batch_number?: string
          before_qty?: number | null
          created_at?: string
          id?: number
          is_synthetic?: boolean
          material_id?: number
          movement_date?: string
          movement_type?: string
          notes?: string
          performed_by?: number | null
          production_order_id?: number | null
          purchase_order_id?: number | null
          quantity?: number
          reference_code?: string
          warehouse_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "stock_movements_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "v_materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_performed_by_fkey"
            columns: ["performed_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_performed_by_fkey"
            columns: ["performed_by"]
            isOneToOne: false
            referencedRelation: "v_team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_production_order_id_fkey"
            columns: ["production_order_id"]
            isOneToOne: false
            referencedRelation: "production_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_production_order_id_fkey"
            columns: ["production_order_id"]
            isOneToOne: false
            referencedRelation: "v_production_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_purchase_order_id_fkey"
            columns: ["purchase_order_id"]
            isOneToOne: false
            referencedRelation: "purchase_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_purchase_order_id_fkey"
            columns: ["purchase_order_id"]
            isOneToOne: false
            referencedRelation: "v_purchase_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "v_warehouses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      suppliers: {
        Row: {
          avg_lead_time_days: number
          code: string
          contact_email: string
          country: string
          id: number
          is_synthetic: boolean
          name: string
          on_time_rate: number
        }
        ComputedFields: never
        Insert: {
          avg_lead_time_days: number
          code: string
          contact_email: string
          country: string
          id?: number
          is_synthetic?: boolean
          name: string
          on_time_rate: number
        }
        Update: {
          avg_lead_time_days?: number
          code?: string
          contact_email?: string
          country?: string
          id?: number
          is_synthetic?: boolean
          name?: string
          on_time_rate?: number
        }
        Relationships: []
      }
      team_members: {
        Row: {
          auth_user_id: string | null
          created_at: string
          department: string
          email: string
          full_name: string
          id: number
          invited_role: Database["public"]["Enums"]["app_role"]
          is_active: boolean
        }
        ComputedFields: never
        Insert: {
          auth_user_id?: string | null
          created_at?: string
          department?: string
          email: string
          full_name: string
          id?: number
          invited_role?: Database["public"]["Enums"]["app_role"]
          is_active?: boolean
        }
        Update: {
          auth_user_id?: string | null
          created_at?: string
          department?: string
          email?: string
          full_name?: string
          id?: number
          invited_role?: Database["public"]["Enums"]["app_role"]
          is_active?: boolean
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      warehouses: {
        Row: {
          capacity_units: number
          code: string
          id: number
          is_synthetic: boolean
          location: string
          manager_name: string
          name: string
        }
        ComputedFields: never
        Insert: {
          capacity_units?: number
          code: string
          id?: number
          is_synthetic?: boolean
          location: string
          manager_name: string
          name: string
        }
        Update: {
          capacity_units?: number
          code?: string
          id?: number
          is_synthetic?: boolean
          location?: string
          manager_name?: string
          name?: string
        }
        Relationships: []
      }
    }
    Views: {
      v_bom_items: {
        Row: {
          allocated_qty: number | null
          buyer_name: string | null
          category_name: string | null
          color: string | null
          color_family: string | null
          composition: string | null
          construction: string | null
          due_date: string | null
          gsm: number | null
          id: number | null
          is_synthetic: boolean | null
          issued_qty: number | null
          material_id: number | null
          material_name: string | null
          order_code: string | null
          order_status: string | null
          production_order_id: number | null
          required_qty: number | null
          sku: string | null
          style_name: string | null
          uom: string | null
          width_inches: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "bom_items_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bom_items_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "v_materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bom_items_production_order_id_fkey"
            columns: ["production_order_id"]
            isOneToOne: false
            referencedRelation: "production_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bom_items_production_order_id_fkey"
            columns: ["production_order_id"]
            isOneToOne: false
            referencedRelation: "v_production_orders"
            referencedColumns: ["id"]
          },
        ]
      }
      v_compatibility_approvals: {
        Row: {
          candidate_material_id: number | null
          candidate_name: string | null
          candidate_sku: string | null
          created_at: string | null
          decided_at: string | null
          decision_reason: string | null
          id: number | null
          notes: string | null
          production_order_code: string | null
          qc_status: string | null
          required_qty: number | null
          reviewed_by: number | null
          reviewer_name: string | null
          similarity_score: number | null
          source_material_id: number | null
          source_name: string | null
          source_sku: string | null
          submitted_by: number | null
          submitted_by_name: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "material_compatibility_candidate_material_id_fkey"
            columns: ["candidate_material_id"]
            isOneToOne: false
            referencedRelation: "materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "material_compatibility_candidate_material_id_fkey"
            columns: ["candidate_material_id"]
            isOneToOne: false
            referencedRelation: "v_materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "material_compatibility_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "material_compatibility_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "v_team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "material_compatibility_source_material_id_fkey"
            columns: ["source_material_id"]
            isOneToOne: false
            referencedRelation: "materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "material_compatibility_source_material_id_fkey"
            columns: ["source_material_id"]
            isOneToOne: false
            referencedRelation: "v_materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "material_compatibility_submitted_by_fkey"
            columns: ["submitted_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "material_compatibility_submitted_by_fkey"
            columns: ["submitted_by"]
            isOneToOne: false
            referencedRelation: "v_team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      v_dataset_dates: {
        Row: {
          has_synthetic_materials: boolean | null
          synthetic_end_date: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      v_engine_runs: {
        Row: {
          created_at: string | null
          created_by: number | null
          created_by_name: string | null
          engine_kind: string | null
          engine_name: string | null
          engine_version: string | null
          id: number | null
          material_count: number | null
          metrics_json: string | null
          params_json: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "engine_runs_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "engine_runs_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "v_team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      v_inventory_balances: {
        Row: {
          available_qty: number | null
          batch_number: string | null
          created_at: string | null
          free_qty: number | null
          id: number | null
          material_id: number | null
          material_name: string | null
          reserved_qty: number | null
          sku: string | null
          source: string | null
          unit_cost: number | null
          uom: string | null
          updated_at: string | null
          warehouse_code: string | null
          warehouse_id: number | null
          warehouse_name: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "inventory_balances_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_balances_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "v_materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_balances_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "v_warehouses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_balances_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      v_material_warehouse_stock: {
        Row: {
          available_qty: number | null
          batch_count: number | null
          material_id: number | null
          reserved_qty: number | null
          stock_value: number | null
          warehouse_code: string | null
          warehouse_id: number | null
          warehouse_name: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "inventory_balances_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_balances_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "v_materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_balances_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "v_warehouses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_balances_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      v_materials: {
        Row: {
          available_qty: number | null
          batch_count: number | null
          batch_number: string | null
          category_id: number | null
          category_name: string | null
          color: string | null
          color_family: string | null
          color_fastness_rating: number | null
          composition: string | null
          composition_json: Json | null
          construction: string | null
          gsm: number | null
          id: number | null
          is_synthetic: boolean | null
          last_movement_date: string | null
          lead_time_days: number | null
          material_type: string | null
          min_stock_level: number | null
          name: string | null
          purchase_date: string | null
          purchase_price: number | null
          quality_grade: string | null
          reserved_qty: number | null
          seasonal_peak_months: string | null
          shelf_life_days: number | null
          shrinkage_pct: number | null
          sku: string | null
          stock_value: number | null
          supplier_id: number | null
          supplier_name: string | null
          uom: string | null
          updated_at: string | null
          warehouse_code: string | null
          warehouse_count: number | null
          warehouse_id: number | null
          warehouse_name: string | null
          width_inches: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "materials_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "material_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "materials_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "suppliers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "materials_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "v_warehouses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "materials_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      v_monthly_material_history: {
        Row: {
          closing_qty: number | null
          consumed_qty: number | null
          material_id: number | null
          period_ym: string | null
          received_qty: number | null
          snapshot_value: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "inventory_snapshots_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_snapshots_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "v_materials"
            referencedColumns: ["id"]
          },
        ]
      }
      v_notifications: {
        Row: {
          alert_key: string | null
          created_at: string | null
          id: number | null
          is_read: boolean | null
          material_id: number | null
          message: string | null
          severity: string | null
          sku: string | null
          title: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "notifications_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "v_materials"
            referencedColumns: ["id"]
          },
        ]
      }
      v_production_orders: {
        Row: {
          buyer_name: string | null
          created_at: string | null
          due_date: string | null
          id: number | null
          order_code: string | null
          status: string | null
          style_name: string | null
          target_qty: number | null
          warehouse_code: string | null
          warehouse_id: number | null
          warehouse_name: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "production_orders_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "v_warehouses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_orders_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      v_purchase_order_items: {
        Row: {
          id: number | null
          material_id: number | null
          material_name: string | null
          ordered_qty: number | null
          po_status: string | null
          purchase_order_id: number | null
          received_qty: number | null
          sku: string | null
          unit_price: number | null
          uom: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "purchase_order_items_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_order_items_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "v_materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_order_items_purchase_order_id_fkey"
            columns: ["purchase_order_id"]
            isOneToOne: false
            referencedRelation: "purchase_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_order_items_purchase_order_id_fkey"
            columns: ["purchase_order_id"]
            isOneToOne: false
            referencedRelation: "v_purchase_orders"
            referencedColumns: ["id"]
          },
        ]
      }
      v_purchase_orders: {
        Row: {
          approved_by: number | null
          created_at: string | null
          created_by: number | null
          expected_delivery_date: string | null
          id: number | null
          is_synthetic: boolean | null
          notes: string | null
          order_date: string | null
          po_number: string | null
          received_date: string | null
          status: string | null
          supplier_id: number | null
          supplier_name: string | null
          total_amount: number | null
          warehouse_code: string | null
          warehouse_id: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "purchase_orders_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_orders_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "v_team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_orders_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_orders_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "v_team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_orders_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "suppliers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_orders_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "v_warehouses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_orders_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      v_real_monthly_consumption: {
        Row: {
          consumed_qty: number | null
          material_id: number | null
          period_ym: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "stock_movements_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "v_materials"
            referencedColumns: ["id"]
          },
        ]
      }
      v_recovery_actions: {
        Row: {
          action_type: string | null
          actual_recovered_qty: number | null
          category_id: number | null
          executed_at: string | null
          executed_by: number | null
          executed_by_name: string | null
          id: number | null
          material_id: number | null
          material_name: string | null
          outcome_notes: string | null
          realized_net_value: number | null
          recommendation_id: number | null
          sku: string | null
          strategy: string | null
          warehouse_id: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "materials_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "material_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "materials_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "v_warehouses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "materials_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recovery_actions_executed_by_fkey"
            columns: ["executed_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recovery_actions_executed_by_fkey"
            columns: ["executed_by"]
            isOneToOne: false
            referencedRelation: "v_team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recovery_actions_recommendation_id_fkey"
            columns: ["recommendation_id"]
            isOneToOne: false
            referencedRelation: "recovery_recommendations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recovery_actions_recommendation_id_fkey"
            columns: ["recommendation_id"]
            isOneToOne: false
            referencedRelation: "v_recovery_recommendations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recovery_recommendations_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recovery_recommendations_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "v_materials"
            referencedColumns: ["id"]
          },
        ]
      }
      v_recovery_recommendations: {
        Row: {
          approval_status: string | null
          approved_by: number | null
          approved_by_name: string | null
          assumption_settings_json: string | null
          assumptions_json: string | null
          category_id: number | null
          created_at: string | null
          estimated_costs: number | null
          gross_estimated_value: number | null
          id: number | null
          material_id: number | null
          material_name: string | null
          net_estimated_value: number | null
          notes: string | null
          quality_grade: string | null
          recoverable_qty: number | null
          sku: string | null
          strategy: string | null
          target_material_id: number | null
          target_reference: string | null
          uom: string | null
          updated_at: string | null
          value_type: string | null
          warehouse_code: string | null
          warehouse_id: number | null
          warehouse_name: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "materials_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "material_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "materials_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "v_warehouses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "materials_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recovery_recommendations_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recovery_recommendations_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "v_team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recovery_recommendations_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recovery_recommendations_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "v_materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recovery_recommendations_target_material_id_fkey"
            columns: ["target_material_id"]
            isOneToOne: false
            referencedRelation: "materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recovery_recommendations_target_material_id_fkey"
            columns: ["target_material_id"]
            isOneToOne: false
            referencedRelation: "v_materials"
            referencedColumns: ["id"]
          },
        ]
      }
      v_stock_movements: {
        Row: {
          after_qty: number | null
          batch_number: string | null
          before_qty: number | null
          created_at: string | null
          id: number | null
          is_synthetic: boolean | null
          material_id: number | null
          material_name: string | null
          movement_date: string | null
          movement_type: string | null
          notes: string | null
          performed_by: number | null
          performed_by_name: string | null
          po_number: string | null
          production_order_code: string | null
          production_order_id: number | null
          purchase_order_id: number | null
          quantity: number | null
          reference_code: string | null
          sku: string | null
          uom: string | null
          warehouse_code: string | null
          warehouse_id: number | null
          warehouse_name: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "stock_movements_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "v_materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_performed_by_fkey"
            columns: ["performed_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_performed_by_fkey"
            columns: ["performed_by"]
            isOneToOne: false
            referencedRelation: "v_team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_production_order_id_fkey"
            columns: ["production_order_id"]
            isOneToOne: false
            referencedRelation: "production_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_production_order_id_fkey"
            columns: ["production_order_id"]
            isOneToOne: false
            referencedRelation: "v_production_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_purchase_order_id_fkey"
            columns: ["purchase_order_id"]
            isOneToOne: false
            referencedRelation: "purchase_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_purchase_order_id_fkey"
            columns: ["purchase_order_id"]
            isOneToOne: false
            referencedRelation: "v_purchase_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "v_warehouses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      v_team_members: {
        Row: {
          created_at: string | null
          department: string | null
          email: string | null
          full_name: string | null
          has_account: boolean | null
          id: number | null
          is_active: boolean | null
          role: Database["public"]["Enums"]["app_role"] | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          department?: string | null
          email?: string | null
          full_name?: string | null
          has_account?: never
          id?: number | null
          is_active?: boolean | null
          role?: never
        }
        Update: {
          created_at?: string | null
          department?: string | null
          email?: string | null
          full_name?: string | null
          has_account?: never
          id?: number | null
          is_active?: boolean | null
          role?: never
        }
        Relationships: []
      }
      v_warehouses: {
        Row: {
          capacity_units: number | null
          code: string | null
          id: number | null
          is_synthetic: boolean | null
          location: string | null
          manager_name: string | null
          name: string | null
          sku_count: number | null
          total_value: number | null
        }
        ComputedFields: never
        Relationships: []
      }
    }
    Functions: {
      current_app_role: {
        Args: Record<PropertyKey, never>
        Returns: Database["public"]["Enums"]["app_role"]
      }
      current_member_id: { Args: Record<PropertyKey, never>; Returns: number }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      is_member: { Args: Record<PropertyKey, never>; Returns: boolean }
      sm_add_buyer_restriction: { Args: { p: Json }; Returns: Json }
      sm_add_team_member: { Args: { p: Json }; Returns: Json }
      sm_apply_synthetic_v2: { Args: { p_step: number }; Returns: Json }
      sm_audit: {
        Args: {
          _action: string
          _details: string
          _entity_id: string
          _entity_type: string
          _mid: number
        }
        Returns: undefined
      }
      sm_balance_add: {
        Args: {
          _batch: string
          _material: number
          _qty: number
          _source: string
          _unit_cost: number
          _wh: number
        }
        Returns: Record<string, unknown>
      }
      sm_clear_import_staging: { Args: { p_dataset: string }; Returns: Json }
      sm_consume_stock: {
        Args: {
          _batch: string
          _date: string
          _dest_material: number
          _dest_wh: number
          _material: number
          _mid: number
          _notes: string
          _po: number
          _prod: number
          _qty: number
          _ref: string
          _type: string
          _wh: number
        }
        Returns: number
      }
      sm_create_material: { Args: { p: Json }; Returns: Json }
      sm_create_purchase_order: { Args: { p: Json }; Returns: Json }
      sm_create_recovery: { Args: { p: Json }; Returns: Json }
      sm_delete_buyer_restriction: { Args: { p_id: number }; Returns: Json }
      sm_delete_material: { Args: { p_id: number }; Returns: Json }
      sm_execute_recovery: { Args: { p: Json; p_id: number }; Returns: Json }
      sm_import_materials: {
        Args: { p_reference_date: string; p_rows: Json }
        Returns: Json
      }
      sm_link_member: { Args: { _member_id: number }; Returns: undefined }
      sm_log_compatibility: { Args: { p: Json }; Returns: Json }
      sm_log_copilot: {
        Args: { p_citations: Json; p_query: string; p_response: string }
        Returns: undefined
      }
      sm_log_login: { Args: Record<PropertyKey, never>; Returns: undefined }
      sm_mark_all_notifications_read: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      sm_mark_notification_read: { Args: { p_id: number }; Returns: Json }
      sm_me: { Args: Record<PropertyKey, never>; Returns: Json }
      sm_member_email: { Args: { _mid: number }; Returns: string }
      sm_qc_decision: { Args: { p: Json; p_id: number }; Returns: Json }
      sm_receive_po: { Args: { p: Json; p_id: number }; Returns: Json }
      sm_record_stock_movement: { Args: { p: Json }; Returns: Json }
      sm_recovery_decision: { Args: { p: Json; p_id: number }; Returns: Json }
      sm_require_roles: {
        Args: { _roles: Database["public"]["Enums"]["app_role"][] }
        Returns: number
      }
      sm_reset_dataset: { Args: { p_mode: string }; Returns: Json }
      sm_save_forecast_run: { Args: { p: Json }; Returns: Json }
      sm_save_risk_run: { Args: { p: Json }; Returns: Json }
      sm_stage_import_rows: {
        Args: { p_dataset: string; p_entity: string; p_rows: Json }
        Returns: Json
      }
      sm_sync_alerts: { Args: { p: Json }; Returns: Json }
      sm_update_material: { Args: { p: Json; p_id: number }; Returns: Json }
      sm_update_member_role: {
        Args: { p_member_id: number; p_role: string }
        Returns: Json
      }
      sm_update_po_status: {
        Args: { p_id: number; p_status: string }
        Returns: Json
      }
      sm_update_recovery_assumptions: { Args: { p: Json }; Returns: Json }
    }
    Enums: {
      app_role:
        | "Admin"
        | "Inventory Manager"
        | "Procurement Officer"
        | "Warehouse Manager"
        | "Production Planner"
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
      app_role: [
        "Admin",
        "Inventory Manager",
        "Procurement Officer",
        "Warehouse Manager",
        "Production Planner",
      ],
    },
  },
} as const
