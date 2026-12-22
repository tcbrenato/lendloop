"use client";

import { SignInButton } from "@clerk/nextjs";
import { Authenticated, Unauthenticated, useQuery } from "convex/react";
import Link from "next/link";
import { api } from "../../convex/_generated/api";
import { CATEGORIES } from "@/lib/labels";
import { useToday } from "@/lib/useToday";

export default function HomePage() {
  const today = useToday();
  const tools = useQuery(api.tools.listPublic, today ? { today } : "skip");

  return (
    <main className="mx-auto max-w-4xl px-4 py-10 sm:py-16">
      <header className="text-center">
        <h1 className="text-4xl font-bold tracking-tight text-emerald-800 sm:text-5xl">LendLoop</h1>
        <p className="mt-3 text-lg text-stone-600">Borrow what you need. Lend what you don&apos;t.</p>
        <div className="mt-6">
          <Unauthenticated>
            <SignInButton mode="modal" forceRedirectUrl="/board">
              <button className="btn btn-primary px-5 py-2 text-base">Sign in to lend or borrow</button>
            </SignInButton>
          </Unauthenticated>
          <Authenticated>
            <Link href="/board" className="btn btn-primary px-5 py-2 text-base">
              Open the board
            </Link>
          </Authenticated>
        </div>
      </header>

      <section className="mt-12">
        <h2 className="mb-4 text-xl font-semibold">Available now</h2>
        {tools === undefined ? (
          <p className="text-stone-500">Loading…</p>
        ) : tools.length === 0 ? (
          <p className="text-stone-500">No tools listed yet. Be the first to lend one!</p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {tools.map((tool) => (
              <li key={tool._id} className="card flex items-center justify-between gap-2">
                <span className="font-medium">{tool.name}</span>
                <span className="badge bg-stone-100 text-stone-700">{CATEGORIES[tool.category]}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
