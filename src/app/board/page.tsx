"use client";

import { UserButton } from "@clerk/nextjs";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "../../../convex/_generated/api";
import { AdminView } from "@/components/AdminView";
import { LoanList } from "@/components/LoanList";
import { MyListings } from "@/components/MyListings";
import { ToolsView } from "@/components/ToolsView";
import { errorMessage } from "@/lib/labels";

const TABS = [
  { id: "tools", label: "All tools" },
  { id: "listings", label: "My listings" },
  { id: "requests", label: "My requests" },
  { id: "incoming", label: "Incoming requests" },
  { id: "admin", label: "Admin", adminOnly: true },
] as const;

type TabId = (typeof TABS)[number]["id"];

/** Makes sure the signed-in person has a user row before showing the board. */
function useStoredUser() {
  const { isAuthenticated } = useConvexAuth();
  const store = useMutation(api.users.store);
  const [stored, setStored] = useState(false);
  useEffect(() => {
    if (!isAuthenticated) return;
    store().then(() => setStored(true));
  }, [isAuthenticated, store]);
  return stored;
}

export default function BoardPage() {
  const stored = useStoredUser();
  const me = useQuery(api.users.me, stored ? {} : "skip");
  const updateName = useMutation(api.users.updateName);
  const editName = () => {
    const name = prompt("Name shown to other neighbors", me?.name ?? "");
    if (name !== null) updateName({ name }).catch((e) => alert(errorMessage(e)));
  };
  const [tab, setTab] = useState<TabId>("tools");

  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <header className="mb-6 flex items-center justify-between gap-4">
        <Link href="/" className="text-2xl font-bold text-emerald-800">
          LendLoop
        </Link>
        <div className="flex items-center gap-3 text-sm text-stone-600">
          {me && (
            <span>
              <button onClick={editName} className="underline decoration-dotted" title="Change your display name">
                {me.name}
              </button>
              {me.role === "admin" && <span className="badge ml-2 bg-violet-100 text-violet-800">Admin</span>}
              {me.trustedLender && <span className="badge ml-2 bg-emerald-100 text-emerald-800">Trusted Lender</span>}
            </span>
          )}
          <UserButton />
        </div>
      </header>

      {!me ? (
        <p className="text-stone-500">Loading…</p>
      ) : (
        <>
          <nav className="mb-6 flex gap-1 overflow-x-auto border-b border-stone-200">
            {TABS.filter((t) => !("adminOnly" in t) || me.role === "admin").map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`whitespace-nowrap px-3 py-2 text-sm font-medium ${
                  tab === t.id
                    ? "border-b-2 border-emerald-700 text-emerald-800"
                    : "text-stone-500 hover:text-stone-800"
                }`}
              >
                {t.label}
              </button>
            ))}
          </nav>

          {tab === "tools" && <ToolsView isAdmin={me.role === "admin"} />}
          {tab === "listings" && <MyListings />}
          {tab === "requests" && <LoanList source="mine" />}
          {tab === "incoming" && <LoanList source="incoming" />}
          {tab === "admin" && me.role === "admin" && <AdminView />}
        </>
      )}
    </div>
  );
}
