/** The part of web-push that is used. The package ships no types. */
declare module "web-push" {
  export interface Subscription {
    endpoint: string;
    keys: { p256dh: string; auth: string };
  }
  export interface Options {
    vapidDetails: { subject: string; publicKey: string; privateKey: string };
    TTL?: number;
    urgency?: "very-low" | "low" | "normal" | "high";
    timeout?: number;
  }
  export function sendNotification(subscription: Subscription, payload: string, options: Options): Promise<{ statusCode: number }>;
}
