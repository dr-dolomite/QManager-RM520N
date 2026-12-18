"use client";

// Sidebar header brand link to the dashboard.

import Image from "next/image";
import Link from "next/link";

import QManagerMark from "@/public/qmanager-mark.svg";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { SeasonalSnowCap } from "@/components/holiday/snow-cap";
import { APP_VERSION } from "@/lib/i18n/app-version";

// A plain link home that shrinks to the mark on the icon rail.
export function SidebarBrand() {
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton size="lg" className="gap-2.5 px-2.5" asChild>
          <Link href="/dashboard">
            <span className="relative size-[1.875rem] shrink-0">
              <Image
                src={QManagerMark}
                alt=""
                aria-hidden="true"
                className="size-full"
                priority
              />
              <SeasonalSnowCap />
            </span>
            <div className="grid flex-1 text-left leading-tight">
              <span className="truncate text-sm font-semibold">QManager</span>
              <span className="text-sidebar-foreground/70 truncate text-xs tabular-nums">
                {APP_VERSION}
              </span>
            </div>
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
