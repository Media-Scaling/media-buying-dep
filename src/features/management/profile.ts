import { supabase } from "@/integrations/supabase/client";

/**
 * Client-side mirror of the limits the database enforces on public.profiles (0011).
 * The database stays the source of truth: these only give earlier feedback, and the
 * messages match the database's so the user sees the same wording either way.
 */
export const PROFILE_LIMITS = {
  fullName: 120,
  jobTitle: 80,
  phone: 32,
  avatarBytes: 2 * 1024 * 1024,
} as const;

export const AVATAR_BUCKET = "avatars";
export const AVATAR_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;

const PHONE_PATTERN = /^[0-9 +()\-.]*$/;

export type ProfileForm = { fullName: string; jobTitle: string; phone: string };

export function validateProfileForm(form: ProfileForm): string | null {
  const fullName = form.fullName.trim();
  const jobTitle = form.jobTitle.trim();
  const phone = form.phone.trim();
  if (!fullName) return "Name cannot be blank.";
  if (fullName.length > PROFILE_LIMITS.fullName) return "Name must be 120 characters or fewer.";
  if (jobTitle.length > PROFILE_LIMITS.jobTitle) return "Job title must be 80 characters or fewer.";
  if (phone.length > PROFILE_LIMITS.phone) return "Phone must be 32 characters or fewer.";
  if (!PHONE_PATTERN.test(phone)) return "Phone can only contain digits, spaces and + ( ) - .";
  return null;
}

export function validateAvatarFile(file: File): string | null {
  if (!(AVATAR_TYPES as readonly string[]).includes(file.type))
    return "Use a PNG, JPEG or WebP image.";
  if (file.size > PROFILE_LIMITS.avatarBytes) return "The picture must be 2 MB or smaller.";
  return null;
}

/** Updates the signed-in user's own row. Throws with the database message on failure. */
export async function updateOwnProfile(
  userId: string,
  values: {
    full_name?: string;
    job_title?: string | null;
    phone?: string | null;
    avatar_url?: string | null;
  },
) {
  const { data, error } = await supabase
    .from("profiles")
    .update(values)
    .eq("id", userId)
    .select("id");
  if (error) throw new Error(error.message);
  if (!data || data.length === 0) throw new Error("Your profile could not be updated.");
}

const EXTENSION_BY_TYPE: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

/** Path of a file in the avatars bucket when the URL points there, otherwise null. */
function avatarPathFromUrl(url: string | null | undefined) {
  if (!url) return null;
  const marker = `/storage/v1/object/public/${AVATAR_BUCKET}/`;
  const index = url.indexOf(marker);
  if (index === -1) return null;
  return decodeURIComponent(url.slice(index + marker.length).split("?")[0] ?? "") || null;
}

/** Deletes the previous picture when it lives in the user's own folder. Best effort. */
async function removePreviousAvatar(userId: string, previousUrl: string | null | undefined) {
  const path = avatarPathFromUrl(previousUrl);
  if (!path || !path.startsWith(`${userId}/`)) return;
  await supabase.storage.from(AVATAR_BUCKET).remove([path]);
}

/**
 * Uploads a new picture under `<uid>/avatar-<timestamp>.<ext>` (a new name each
 * time so no cache serves the old one), saves its public URL on the profile and
 * then removes the previous file.
 */
export async function uploadOwnAvatar(
  userId: string,
  file: File,
  previousUrl: string | null | undefined,
) {
  const invalid = validateAvatarFile(file);
  if (invalid) throw new Error(invalid);

  const path = `${userId}/avatar-${Date.now()}.${EXTENSION_BY_TYPE[file.type] ?? "png"}`;
  const bucket = supabase.storage.from(AVATAR_BUCKET);
  const { error: uploadError } = await bucket.upload(path, file, {
    contentType: file.type,
    cacheControl: "3600",
    upsert: false,
  });
  if (uploadError) throw new Error(uploadError.message);

  const { data } = bucket.getPublicUrl(path);
  try {
    await updateOwnProfile(userId, { avatar_url: data.publicUrl });
  } catch (error) {
    await bucket.remove([path]);
    throw error;
  }
  await removePreviousAvatar(userId, previousUrl).catch(() => undefined);
  return data.publicUrl;
}

/** Clears the picture on the profile and deletes the stored file. */
export async function removeOwnAvatar(userId: string, previousUrl: string | null | undefined) {
  await updateOwnProfile(userId, { avatar_url: null });
  await removePreviousAvatar(userId, previousUrl).catch(() => undefined);
}
