"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import { STATUS_STYLES, errorMessage, timeAgo } from "@/lib/labels";

type Loan = FunctionReturnType<typeof api.loans.myRequests>[number];
type Source = "mine" | "incoming" | "all";

const QUERIES = {
  mine: api.loans.myRequests,
  incoming: api.loans.incoming,
  all: api.loans.all,
} as const;

const EMPTY_TEXT: Record<Source, string> = {
  mine: "You have not requested anything yet.",
  incoming: "Nobody has asked to borrow your tools yet.",
  all: "No loans yet.",
};

export function LoanList({ source }: { source: Source }) {
  const loans = useQuery(QUERIES[source]);
  if (loans === undefined) return <p className="text-stone-500">Loading…</p>;
  if (loans.length === 0) return <p className="text-stone-500">{EMPTY_TEXT[source]}</p>;
  return (
    <ul className="flex flex-col gap-3">
      {loans.map((loan) => (
        <LoanCard key={loan._id} loan={loan} source={source} />
      ))}
    </ul>
  );
}

const ACTIVITY_LABEL = {
  notification: "Notification",
  reminder: "Reminder",
  workflow_error: "Workflow error",
} as const;

function LoanCard({ loan, source }: { loan: Loan; source: Source }) {
  const approve = useMutation(api.loans.approve);
  const decline = useMutation(api.loans.decline);
  const markReturned = useMutation(api.loans.markReturned);
  const cancel = useMutation(api.loans.cancel);
  const run = (action: Promise<unknown>) => action.catch((e) => alert(errorMessage(e)));

  const who =
    source === "mine"
      ? `from ${loan.ownerName}`
      : source === "incoming"
        ? `requested by ${loan.borrowerName}`
        : `${loan.borrowerName} borrows from ${loan.ownerName}`;

  return (
    <li className="card flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-semibold">{loan.toolName}</h3>
          <p className="text-xs text-stone-500">
            {who} · {loan.startDate} → {loan.endDate}
          </p>
        </div>
        <span className={`badge ${STATUS_STYLES[loan.status]}`}>{loan.status}</span>
      </div>

      {loan.activity.length > 0 && (
        <ul className="text-xs text-stone-500">
          {loan.activity.map((a, i) => (
            <li key={i} className={a.status === "failed" ? "text-red-700" : undefined}>
              {ACTIVITY_LABEL[a.kind]} {a.status} {timeAgo(a.at)}
            </li>
          ))}
        </ul>
      )}

      <div className="flex gap-2">
        {source === "incoming" && loan.status === "pending" && (
          <>
            <button className="btn btn-primary" onClick={() => run(approve({ loanId: loan._id }))}>
              Approve
            </button>
            <button className="btn btn-ghost" onClick={() => run(decline({ loanId: loan._id }))}>
              Decline
            </button>
          </>
        )}
        {source === "incoming" && loan.status === "approved" && (
          <button className="btn btn-ghost" onClick={() => run(markReturned({ loanId: loan._id }))}>
            Mark as returned
          </button>
        )}
        {source === "mine" && loan.status === "pending" && (
          <button className="btn btn-ghost" onClick={() => run(cancel({ loanId: loan._id }))}>
            Cancel request
          </button>
        )}
      </div>
    </li>
  );
}
