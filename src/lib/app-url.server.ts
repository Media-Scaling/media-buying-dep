import { getRequest } from "@tanstack/react-start/server";
import { resolveAppUrl } from "@/lib/app-url";

export function getAppUrl() {
  const request = getRequest();
  return resolveAppUrl(process.env, request?.headers.get("origin"));
}
