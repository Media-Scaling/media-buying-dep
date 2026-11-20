import { createMiddleware } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** Adds the application's active-profile rule without modifying generated auth infrastructure. */
export const requireActiveSupabaseAuth = createMiddleware({ type: "function" })
  .middleware([requireSupabaseAuth])
  .server(async ({ next, context }) => {
    const { data: profile, error } = await context.supabase
      .from("profiles")
      .select("is_active")
      .eq("id", context.userId)
      .maybeSingle();

    if (error || !profile?.is_active) {
      throw new Error("Forbidden: Active user required");
    }

    return next();
  });
