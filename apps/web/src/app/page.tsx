"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { api } from "@/lib/api";

export default function Home() {
  const router = useRouter();
  useEffect(() => {
    api("/auth/me")
      .then(() => router.replace("/chat"))
      .catch(() => router.replace("/login"));
  }, [router]);
  return <main className="flex h-full items-center justify-center text-sm text-stone-500">Loading…</main>;
}
