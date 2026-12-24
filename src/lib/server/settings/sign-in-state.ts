import { redirect } from "next/navigation";
import { START_PAGES, type StartPage } from "@/lib/settings/model";
import { codeNeeded, getSessionUser } from "@/lib/server/session";
import { getPreferences } from "./preferences";
import { recordSignIn } from "./security";

/** The page somebody wants to see first. */
export async function startPathOf(userId: string): Promise<string> {
  const page: StartPage = await getPreferences(userId).then(({ preferences }) => preferences.startPage, () => "home");
  return `/${START_PAGES.includes(page) ? page : "home"}`;
}

/** For the pages for signing in and up: whoever is signed in goes on, whoever owes a code gives it there. */
export async function signInState(next?: string): Promise<"signed-out" | "code-needed"> {
  const user = await getSessionUser().catch(() => null);
  if (user) redirect(next && !/^\/sign-(in|up)\b/.test(next) ? next : await startPathOf(user.id));
  return (await codeNeeded().catch(() => null)) ? "code-needed" : "signed-out";
}

/** The last step of signing in, with or without a code. */
export async function signedInAnswer(userId: string): Promise<{ startPage: string }> {
  await recordSignIn(userId);
  return { startPage: await startPathOf(userId) };
}
