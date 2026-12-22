"use client";

import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { errorMessage, timeAgo } from "@/lib/labels";
import { LoanList } from "./LoanList";

export function AdminView() {
  const users = useQuery(api.users.listForAdmin);
  const failures = useQuery(api.automation.recentFailures);
  const setTrusted = useMutation(api.users.setTrustedLender);

  return (
    <div className="flex flex-col gap-8">
      <section>
        <h2 className="mb-3 font-semibold">Automation failures</h2>
        {failures === undefined ? (
          <p className="text-stone-500">Loading…</p>
        ) : failures.length === 0 ? (
          <p className="text-sm text-stone-500">No failures. All automations are healthy.</p>
        ) : (
          <ul className="card flex flex-col gap-1 text-sm">
            {failures.map((f) => (
              <li key={f._id} className="text-red-700">
                {f.detail} <span className="text-stone-500">({timeAgo(f.at)})</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2 className="mb-3 font-semibold">Members</h2>
        {users === undefined ? (
          <p className="text-stone-500">Loading…</p>
        ) : (
          <div className="card overflow-x-auto p-0">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-stone-200 text-stone-500">
                <tr>
                  <th className="px-4 py-2 font-medium">Name</th>
                  <th className="px-4 py-2 font-medium">Email</th>
                  <th className="px-4 py-2 font-medium">Role</th>
                  <th className="px-4 py-2 font-medium">Trusted Lender</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u._id} className="border-b border-stone-100 last:border-0">
                    <td className="px-4 py-2">{u.name}</td>
                    <td className="px-4 py-2 text-stone-500">{u.email}</td>
                    <td className="px-4 py-2">{u.role}</td>
                    <td className="px-4 py-2">
                      <input
                        type="checkbox"
                        aria-label={`Trusted Lender: ${u.name}`}
                        checked={u.trustedLender}
                        onChange={(e) =>
                          setTrusted({ userId: u._id, trusted: e.target.checked }).catch((err) =>
                            alert(errorMessage(err)),
                          )
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <h2 className="mb-3 font-semibold">All loans</h2>
        <LoanList source="all" />
      </section>
    </div>
  );
}
