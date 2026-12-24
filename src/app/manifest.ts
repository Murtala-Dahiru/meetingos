import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "MeetingOS",
    short_name: "MeetingOS",
    description: "Chat, video meetings, scheduling, people and meeting records in one workspace.",
    start_url: "/home",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#edeff4",
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
      { src: "/brand/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/brand/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
