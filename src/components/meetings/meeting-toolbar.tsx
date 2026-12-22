"use client";

/**
 * Meeting toolbar — every button operates on the real media session via the
 * meeting engine. Host-only controls render only for host/co-host roles
 * (from the server-issued participant record), and destructive actions ask
 * for confirmation.
 */

import * as React from "react";
import {
  CircleStop,
  Hand,
  Circle,
  LayoutGrid,
  MessageSquare,
  MonitorUp,
  MoreHorizontal,
  MoreVertical,
  PanelRight,
  PhoneOff,
  Presentation,
  Users,
  Video as VideoIcon,
  VideoOff,
  Mic,
  MicOff,
  Smile,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipProvider } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export type MeetingLayout = "gallery" | "speaker" | "presentation";

/** Phase 5 room modes — the working style of the whole live room. */
export type RoomMode = "conversation" | "collaboration" | "presentation";

export interface MeetingToolbarProps {
  micEnabled: boolean;
  cameraEnabled: boolean;
  screenSharing: boolean;
  handRaised: boolean;
  chatOpen: boolean;
  unreadChatCount: number;
  participantsOpen: boolean;
  isHost: boolean;
  layout: MeetingLayout;
  recording?: boolean;
  onToggleRecording?: () => void;
  onToggleMic: () => void;
  onToggleCamera: () => void;
  onToggleScreenShare: () => void;
  onToggleHand: () => void;
  onToggleChat: () => void;
  onToggleParticipants: () => void;
  /** Phase 5: workspace panel open (collaboration surface beside video). */
  workspaceOpen?: boolean;
  onToggleWorkspace?: () => void;
  /** Phase 5: room mode (conversation / collaboration / presentation). */
  roomMode?: RoomMode;
  onRoomModeChange?: (mode: RoomMode) => void;
  onLayoutChange: (layout: MeetingLayout) => void;
  onReaction: (emoji: string) => void;
  onLeave: () => void;
  onEndForEveryone: () => void;
  onOpenDevices: () => void;
  onOpenDetails: () => void;
  disabled?: boolean;
}

const REACTIONS = ["👍", "👏", "❤️", "😂", "😮", "🎉"];

function ToolbarButton({
  label,
  active,
  destructive,
  badge,
  onClick,
  children,
  disabled,
}: {
  label: string;
  active?: boolean;
  destructive?: boolean;
  badge?: number;
  onClick: () => void;
  children: React.ReactNode;
  disabled?: boolean;
}) {
  return (
    <Tooltip content={label} side="top">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={label}
        aria-pressed={active}
        onClick={onClick}
        disabled={disabled}
        className={cn(
          "relative size-11 rounded-xl text-white/90 hover:bg-white/10 hover:text-white",
          active && "bg-brand-600 text-white hover:bg-brand-600",
          destructive && "text-red-400 hover:bg-red-500/15 hover:text-red-300",
        )}
      >
        {children}
        {badge && badge > 0 ? (
          <span className="absolute -right-0.5 -top-0.5 flex size-4.5 min-w-4.5 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">
            {badge > 9 ? "9+" : badge}
          </span>
        ) : null}
      </Button>
    </Tooltip>
  );
}

export function MeetingToolbar(props: MeetingToolbarProps) {
  return (
    <TooltipProvider delayDuration={250}>
      <div
        role="toolbar"
        aria-label="Meeting controls"
        className="pointer-events-auto flex flex-wrap items-center justify-center gap-1 rounded-2xl border border-white/10 bg-slate-900/80 p-2 shadow-2xl backdrop-blur-xl sm:gap-1.5"
      >
        <ToolbarButton
          label={props.micEnabled ? "Mute microphone" : "Unmute microphone"}
          active={!props.micEnabled}
          onClick={props.onToggleMic}
          disabled={props.disabled}
        >
          {props.micEnabled ? <Mic /> : <MicOff className="text-red-400" />}
        </ToolbarButton>

        <ToolbarButton
          label={props.cameraEnabled ? "Turn camera off" : "Turn camera on"}
          active={!props.cameraEnabled}
          onClick={props.onToggleCamera}
          disabled={props.disabled}
        >
          {props.cameraEnabled ? <VideoIcon /> : <VideoOff className="text-red-400" />}
        </ToolbarButton>

        <ToolbarButton
          label={props.screenSharing ? "Stop sharing" : "Share screen"}
          active={props.screenSharing}
          onClick={props.onToggleScreenShare}
          disabled={props.disabled}
        >
          <MonitorUp />
        </ToolbarButton>

        <ToolbarButton
          label={props.handRaised ? "Lower hand" : "Raise hand"}
          active={props.handRaised}
          onClick={props.onToggleHand}
          disabled={props.disabled}
        >
          <Hand />
        </ToolbarButton>

        {/* Reactions */}
        <DropdownMenu>
          <Tooltip content="Reactions" side="top">
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                aria-label="Send a reaction"
                className="size-11 rounded-xl text-white/90 hover:bg-white/10 hover:text-white"
              >
                <Smile />
              </Button>
            </DropdownMenuTrigger>
          </Tooltip>
          <DropdownMenuContent side="top" align="center">
            <DropdownMenuLabel>Reactions</DropdownMenuLabel>
            <div className="flex gap-1 px-1 pb-1">
              {REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => props.onReaction(emoji)}
                  className="rounded-lg px-2 py-1.5 text-xl transition-transform hover:scale-125 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
                  aria-label={`React with ${emoji}`}
                >
                  {emoji}
                </button>
              ))}
            </div>
          </DropdownMenuContent>
        </DropdownMenu>

        <ToolbarButton
          label="Chat"
          active={props.chatOpen}
          badge={props.unreadChatCount}
          onClick={props.onToggleChat}
        >
          <MessageSquare />
        </ToolbarButton>

        <ToolbarButton
          label="Participants"
          active={props.participantsOpen}
          onClick={props.onToggleParticipants}
        >
          <Users />
        </ToolbarButton>

        {props.onToggleWorkspace ? (
          <ToolbarButton
            label="Workspace — agenda, notes, whiteboard, decisions"
            active={Boolean(props.workspaceOpen)}
            onClick={props.onToggleWorkspace}
          >
            <PanelRight />
          </ToolbarButton>
        ) : null}

        {props.isHost && props.onToggleRecording ? (
          <ToolbarButton
            label={props.recording ? "Stop recording" : "Record meeting"}
            active={Boolean(props.recording)}
            destructive={Boolean(props.recording)}
            onClick={props.onToggleRecording}
          >
            <Circle className={cn("size-4", props.recording && "animate-pulse")} />
          </ToolbarButton>
        ) : null}

        {/* Room mode + conversation layout */}
        <DropdownMenu>
          <Tooltip content="Room mode" side="top">
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                aria-label="Change room mode"
                className="size-11 rounded-xl text-white/90 hover:bg-white/10 hover:text-white"
              >
                {props.roomMode === "presentation" ? (
                  <Presentation />
                ) : props.roomMode === "collaboration" ? (
                  <PanelRight />
                ) : (
                  <LayoutGrid />
                )}
              </Button>
            </DropdownMenuTrigger>
          </Tooltip>
          <DropdownMenuContent side="top" align="end">
            <DropdownMenuLabel>Room mode</DropdownMenuLabel>
            <DropdownMenuItem onClick={() => props.onRoomModeChange?.("conversation")}>
              <LayoutGrid className="mr-2 size-4" /> Conversation — video first
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => props.onRoomModeChange?.("collaboration")}>
              <PanelRight className="mr-2 size-4" /> Collaboration — video + workspace
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => props.onRoomModeChange?.("presentation")}>
              <Presentation className="mr-2 size-4" /> Presentation — shared material
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Conversation layout</DropdownMenuLabel>
            <DropdownMenuItem onClick={() => props.onLayoutChange("gallery")}>
              <LayoutGrid className="mr-2 size-4" /> Gallery
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => props.onLayoutChange("speaker")}>
              <Users className="mr-2 size-4" /> Speaker
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        {/* More options */}
        <DropdownMenu>
          <Tooltip content="More options" side="top">
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                aria-label="More options"
                className="size-11 rounded-xl text-white/90 hover:bg-white/10 hover:text-white"
              >
                <MoreVertical />
              </Button>
            </DropdownMenuTrigger>
          </Tooltip>
          <DropdownMenuContent side="top" align="end">
            <DropdownMenuItem onClick={props.onOpenDevices}>
              <MoreHorizontal className="mr-2 size-4" /> Devices &amp; settings
            </DropdownMenuItem>
            <DropdownMenuItem onClick={props.onOpenDetails}>
              <CircleStop className="mr-2 size-4" /> Meeting details
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        {/* Leave / End */}
        {props.isHost ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                aria-label="Leave meeting"
                className="ml-1 h-11 gap-2 rounded-xl bg-red-600 px-4 font-semibold text-white hover:bg-red-500"
              >
                <PhoneOff className="size-4" />
                <span className="hidden sm:inline">Leave</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="end">
              <DropdownMenuItem onClick={props.onLeave} className="font-medium">
                <PhoneOff className="mr-2 size-4" /> Leave meeting
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={props.onEndForEveryone}
                className="text-red-600 focus:text-red-600"
              >
                <CircleStop className="mr-2 size-4" /> End for everyone
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <Button
            type="button"
            aria-label="Leave meeting"
            onClick={props.onLeave}
            className="ml-1 h-11 gap-2 rounded-xl bg-red-600 px-4 font-semibold text-white hover:bg-red-500"
          >
            <PhoneOff className="size-4" />
            <span className="hidden sm:inline">Leave</span>
          </Button>
        )}
      </div>
    </TooltipProvider>
  );
}
