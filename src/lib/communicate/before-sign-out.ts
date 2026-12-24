/** What has to happen while the person is still signed in: leave a call, clear what was kept on this device. */

const tasks = new Set<() => Promise<unknown> | void>();

export function onSignOut(task: () => Promise<unknown> | void): () => void {
  tasks.add(task);
  return () => void tasks.delete(task);
}

export async function beforeSignOut(): Promise<void> {
  // Signing out must not hang on a lost connection.
  await Promise.race([Promise.allSettled([...tasks].map(async (task) => task())), new Promise((resolve) => setTimeout(resolve, 2_500))]);
}
