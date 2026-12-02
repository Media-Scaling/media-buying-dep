import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { UserAvatar } from "@/components/app/user-avatar";
import { invalidateAfterWrite } from "@/features/data-sync";
import {
  AVATAR_TYPES,
  PROFILE_LIMITS,
  removeOwnAvatar,
  updateOwnProfile,
  uploadOwnAvatar,
  validateAvatarFile,
  validateProfileForm,
  type ProfileForm,
} from "@/features/management/profile";
import { ROLE_LABEL, amDisplayName, type AccountManager } from "@/lib/am";

function formFromProfile(profile: AccountManager): ProfileForm {
  return {
    fullName: profile.full_name ?? "",
    jobTitle: profile.job_title ?? "",
    phone: profile.phone ?? "",
  };
}

/** The signed-in user's own profile: picture, name, job title and phone. */
export function ProfileCard({ profile }: { profile: AccountManager }) {
  const queryClient = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState<ProfileForm>(() => formFromProfile(profile));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState<"upload" | "remove" | null>(null);

  const saved = formFromProfile(profile);
  const dirty =
    form.fullName.trim() !== saved.fullName.trim() ||
    form.jobTitle.trim() !== saved.jobTitle.trim() ||
    form.phone.trim() !== saved.phone.trim();
  const displayName = form.fullName.trim() || amDisplayName(profile);

  async function refresh() {
    // Profiles feed the app shell, the Team list and every Client Partner name.
    await invalidateAfterWrite(queryClient, "team");
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    const invalid = validateProfileForm(form);
    if (invalid) {
      setError(invalid);
      return;
    }
    setSaving(true);
    try {
      await updateOwnProfile(profile.id, {
        full_name: form.fullName.trim(),
        job_title: form.jobTitle.trim() || null,
        phone: form.phone.trim() || null,
      });
      await refresh();
      toast.success("Profile saved");
    } catch (err) {
      const message = (err as Error).message;
      setError(message);
      toast.error("Couldn't save your profile", { description: message });
    } finally {
      setSaving(false);
    }
  }

  async function onFileChosen(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const invalid = validateAvatarFile(file);
    if (invalid) {
      toast.error("Couldn't use that picture", { description: invalid });
      return;
    }
    setAvatarBusy("upload");
    try {
      await uploadOwnAvatar(profile.id, file, profile.avatar_url);
      await refresh();
      toast.success("Picture updated");
    } catch (err) {
      toast.error("Couldn't upload the picture", { description: (err as Error).message });
    } finally {
      setAvatarBusy(null);
    }
  }

  async function removePicture() {
    setAvatarBusy("remove");
    try {
      await removeOwnAvatar(profile.id, profile.avatar_url);
      await refresh();
      toast.success("Picture removed");
    } catch (err) {
      toast.error("Couldn't remove the picture", { description: (err as Error).message });
    } finally {
      setAvatarBusy(null);
    }
  }

  return (
    <section
      aria-labelledby="profile-heading"
      className="w-full max-w-2xl rounded-xl bg-card p-4 shadow-card sm:p-5"
    >
      <h2 id="profile-heading" className="text-[15px] font-semibold tracking-[-0.01em]">
        Profile
      </h2>
      <p className="mt-1 text-[13px] text-muted-foreground">
        How you appear to the team across the Hub.
      </p>

      <div className="mt-5 flex flex-wrap items-center gap-4">
        <UserAvatar
          name={displayName}
          src={profile.avatar_url}
          className="size-16"
          fallbackClassName="text-lg"
        />
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={avatarBusy !== null}
              onClick={() => fileInput.current?.click()}
            >
              {avatarBusy === "upload"
                ? "Uploading..."
                : profile.avatar_url
                  ? "Replace picture"
                  : "Upload picture"}
            </Button>
            {profile.avatar_url && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={avatarBusy !== null}
                onClick={() => void removePicture()}
              >
                {avatarBusy === "remove" ? "Removing..." : "Remove"}
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">PNG, JPEG or WebP, up to 2 MB.</p>
          <input
            ref={fileInput}
            type="file"
            accept={AVATAR_TYPES.join(",")}
            className="sr-only"
            tabIndex={-1}
            aria-label="Choose a profile picture"
            onChange={(event) => void onFileChosen(event)}
          />
        </div>
      </div>

      <form className="mt-6 space-y-4" onSubmit={submit} noValidate>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="profile-name">Full name</Label>
            <Input
              id="profile-name"
              required
              autoComplete="name"
              maxLength={PROFILE_LIMITS.fullName}
              value={form.fullName}
              onChange={(event) => setForm((f) => ({ ...f, fullName: event.target.value }))}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="profile-job-title">Job title</Label>
            <Input
              id="profile-job-title"
              autoComplete="organization-title"
              maxLength={PROFILE_LIMITS.jobTitle}
              placeholder="Media Buyer"
              value={form.jobTitle}
              onChange={(event) => setForm((f) => ({ ...f, jobTitle: event.target.value }))}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="profile-phone">Phone</Label>
            <Input
              id="profile-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              maxLength={PROFILE_LIMITS.phone}
              placeholder="+1 (555) 000-0000"
              value={form.phone}
              onChange={(event) => setForm((f) => ({ ...f, phone: event.target.value }))}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="profile-email">Email</Label>
            <Input id="profile-email" value={profile.email ?? ""} readOnly disabled />
            <p className="text-xs text-muted-foreground">
              Your sign-in email can't be changed here.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="profile-role">Role</Label>
            <Input id="profile-role" value={ROLE_LABEL[profile.role]} readOnly disabled />
          </div>
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={saving || !dirty}>
            {saving ? "Saving..." : "Save profile"}
          </Button>
          {dirty && (
            <Button
              type="button"
              variant="ghost"
              disabled={saving}
              onClick={() => {
                setForm(saved);
                setError(null);
              }}
            >
              Discard changes
            </Button>
          )}
        </div>
      </form>
    </section>
  );
}
