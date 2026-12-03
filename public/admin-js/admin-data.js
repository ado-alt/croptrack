
import { supabase } from "../js/supabase.js";
import { joinFarmInputRecords } from "../mjs/admin-farm-inputs.mjs";

export async function getAdminProfile() {
  const { data: userData, error: userError } = await supabase.auth.getUser();

  if (userError) throw userError;
  if (!userData?.user) return null;

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("id, name, email, role, is_active")
    .eq("id", userData.user.id)
    .maybeSingle();

  if (profileError) throw profileError;
  return profile;
}

export async function loadAdminDashboardRecords() {
  const [
    farmersResult,
    fieldsResult,
    cropsResult,
    reportsResult,
    harvestReportsResult,
  ] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, name, email, role, is_active")
      .eq("role", "farmer"),

    supabase
      .from("fields")
      .select(`
        id,
        name,
        user_id,
        moisture_min,
        moisture_critical_min,
        temp_max,
        temp_critical_max,
        humidity_min,
        humidity_critical_min,
        humidity_max,
        humidity_critical_max,
        soil_ph_min,
        soil_ph_critical_min,
        soil_ph_max,
        soil_ph_critical_max
      `)
      .order("id", { ascending: true }),

    supabase
      .from("crops")
      .select("id, field_id, crop_type, planting_date, harvest_date, status, deleted_at")
      .is("deleted_at", null)
      .order("planting_date", { ascending: false }),

    supabase
      .from("crop_harvest_reports")
      .select("id", { count: "exact", head: true })
      .eq("status", "awaiting_admin_verification"),

    supabase
      .from("crop_harvest_reports")
      .select(`
        id,
        crop_id,
        farmer_id,
        resubmitted_from_report_id,
        actual_harvest_date,
        notes,
        status,
        correction_reason,
        submitted_at,
        reviewed_at,
        reviewed_by
      `)
      .order("submitted_at", { ascending: false }),
  ]);

  for (const result of [
    farmersResult,
    fieldsResult,
    cropsResult,
    reportsResult,
    harvestReportsResult,
  ]) {
    if (result.error) throw result.error;
  }

  return {
    farmers: farmersResult.data ?? [],
    fields: fieldsResult.data ?? [],
    crops: cropsResult.data ?? [],
    pendingReportCount: reportsResult.count ?? 0,
    harvestReports: harvestReportsResult.data ?? [],
  };
}

export async function loadAdminFarmInputRecords() {
  const [inputsResult, fieldsResult, farmersResult] = await Promise.all([
    supabase
      .from("farm_inputs")
      .select("id, field_id, input_date, type, item, amount, deleted_at")
      .is("deleted_at", null)
      .order("input_date", { ascending: false })
      .order("id", { ascending: false }),

    supabase
      .from("fields")
      .select("id, name, user_id"),

    supabase
      .from("profiles")
      .select("id, name, email")
      .eq("role", "farmer"),
  ]);

  for (const result of [inputsResult, fieldsResult, farmersResult]) {
    if (result.error) throw result.error;
  }

  return joinFarmInputRecords(
    inputsResult.data ?? [],
    fieldsResult.data ?? [],
    farmersResult.data ?? [],
  );
}

export async function loadLatestAdminFieldReading(fieldId) {
  const { data, error } = await supabase
    .from("sensor_readings")
    .select("field_id, moisture, temperature, humidity, soil_ph, read_at")
    .eq("field_id", fieldId)
    .order("read_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function saveAdminHarvestReview(
  reportId,
  action,
  correctionReason,
) {
  const { error } = await supabase.rpc("admin_review_harvest", {
    p_report_id: reportId,
    p_action: action,
    p_correction_reason: correctionReason,
  });

  if (error) throw error;
}
