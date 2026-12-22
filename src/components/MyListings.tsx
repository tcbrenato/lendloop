"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { CATEGORIES, CONDITIONS, errorMessage, type Category, type Condition } from "@/lib/labels";
import { useToday } from "@/lib/useToday";

type ToolInput = { name: string; category: Category; condition: Condition; description: string };
const EMPTY: ToolInput = { name: "", category: "power_tools", condition: "good", description: "" };

export function MyListings() {
  const today = useToday();
  const tools = useQuery(api.tools.mine, today ? { today } : "skip");
  const create = useMutation(api.tools.create);
  const [editing, setEditing] = useState<Doc<"tools"> | null>(null);

  return (
    <div className="grid gap-6 md:grid-cols-[1fr_1.4fr]">
      <section className="card h-fit">
        <h2 className="mb-3 font-semibold">List a tool</h2>
        <ToolForm submitLabel="List tool" onSubmit={(values) => create(values)} resetAfterSubmit />
      </section>

      <section>
        <h2 className="mb-3 font-semibold">My listings</h2>
        {tools === undefined ? (
          <p className="text-stone-500">Loading…</p>
        ) : tools.length === 0 ? (
          <p className="text-stone-500">You have not listed anything yet.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {tools.map((tool) =>
              editing?._id === tool._id ? (
                <li key={tool._id} className="card">
                  <EditTool tool={tool} onDone={() => setEditing(null)} />
                </li>
              ) : (
                <li key={tool._id} className="card flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-semibold">{tool.name}</h3>
                    {tool.availableNow ? (
                      <span className="badge bg-emerald-100 text-emerald-800">Available</span>
                    ) : (
                      <span className="badge bg-amber-100 text-amber-800">Out until {tool.onLoanUntil}</span>
                    )}
                  </div>
                  <p className="text-xs text-stone-500">
                    {CATEGORIES[tool.category]} · {CONDITIONS[tool.condition]} condition
                  </p>
                  {tool.description && <p className="text-sm text-stone-700">{tool.description}</p>}
                  <div className="mt-2 flex gap-2">
                    <button className="btn btn-ghost" onClick={() => setEditing(tool)}>
                      Edit
                    </button>
                    <DeleteButton tool={tool} />
                  </div>
                </li>
              ),
            )}
          </ul>
        )}
      </section>
    </div>
  );
}

function EditTool({ tool, onDone }: { tool: Doc<"tools">; onDone: () => void }) {
  const update = useMutation(api.tools.update);
  return (
    <ToolForm
      initial={tool}
      submitLabel="Save"
      onSubmit={async (values) => {
        await update({ toolId: tool._id, ...values });
        onDone();
      }}
      onCancel={onDone}
    />
  );
}

function DeleteButton({ tool }: { tool: Doc<"tools"> }) {
  const remove = useMutation(api.tools.remove);
  return (
    <button
      className="btn btn-danger"
      onClick={() => {
        if (confirm(`Delete "${tool.name}"? Pending requests will be cancelled.`)) {
          remove({ toolId: tool._id }).catch((e) => alert(errorMessage(e)));
        }
      }}
    >
      Delete
    </button>
  );
}

function ToolForm(props: {
  initial?: ToolInput;
  submitLabel: string;
  onSubmit: (values: ToolInput) => Promise<unknown>;
  onCancel?: () => void;
  resetAfterSubmit?: boolean;
}) {
  const [values, setValues] = useState<ToolInput>(() => {
    const { name, category, condition, description } = props.initial ?? EMPTY;
    return { name, category, condition, description };
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof ToolInput>(key: K, value: ToolInput[K]) =>
    setValues((v) => ({ ...v, [key]: value }));

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setError(null);
        setBusy(true);
        try {
          await props.onSubmit(values);
          if (props.resetAfterSubmit) setValues(EMPTY);
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="text-sm">
        Name
        <input className="input" required maxLength={80} value={values.name} onChange={(e) => set("name", e.target.value)} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="text-sm">
          Category
          <select className="input" value={values.category} onChange={(e) => set("category", e.target.value as Category)}>
            {Object.entries(CATEGORIES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          Condition
          <select className="input" value={values.condition} onChange={(e) => set("condition", e.target.value as Condition)}>
            {Object.entries(CONDITIONS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="text-sm">
        Short description
        <textarea
          className="input"
          rows={3}
          maxLength={500}
          value={values.description}
          onChange={(e) => set("description", e.target.value)}
        />
      </label>
      {error && <p className="text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {props.submitLabel}
        </button>
        {props.onCancel && (
          <button className="btn btn-ghost" type="button" onClick={props.onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
