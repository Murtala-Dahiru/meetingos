import { createAdminSupabase } from "@/lib/server/supabase";

const ready = new Map<string, Promise<void>>();

/** Makes sure a Storage bucket exists and is private; creates it the first time. */
export function ensurePrivateBucket(name: string): Promise<void> {
  let check = ready.get(name);
  if (!check) {
    check = (async () => {
      const { storage } = createAdminSupabase();
      const { data } = await storage.getBucket(name);
      if (data) {
        if (data.public) throw new Error(`Bucket ${name} is public. Refusing to store private files in it.`);
        return;
      }
      const { error } = await storage.createBucket(name, { public: false });
      if (error && !/already exists/i.test(error.message)) throw error;
    })();
    ready.set(name, check);
    // Try again next time instead of remembering a failure.
    check.catch(() => ready.delete(name));
  }
  return check;
}
