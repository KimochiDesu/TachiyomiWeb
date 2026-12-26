import { useLiveQuery } from "dexie-react-hooks";
import { useState } from "react";
import {
  ConfirmDialog,
  Dialog,
  Empty,
  Icon,
  IconButton,
  Switch,
  TopBar,
} from "../components/ui";
import { db, STATUS_LABEL, type Category, type CategoryRule } from "../db";
import { fits, hasRule } from "../lib/categoryRules";
import { HIDDEN, nsfwStore } from "../lib/nsfw";
import { toast } from "../lib/store";
import { randomId } from "../lib/sync";

/** The categories of the manga library, or with [anime] of the anime library (kept apart, as in Aniyomi). */
export default function Categories({ anime = false }: { anime?: boolean }) {
  const table = anime ? db.animeCategories : db.categories;
  const all = useLiveQuery(
    () => table.orderBy("order").toArray(),
    [anime],
  );
  // the tagged ones are named only in the NSFW view
  const nsfw = nsfwStore.use().on;
  const categories = all?.filter((c) => nsfw || !c.nsfw);
  const [edit, setEdit] = useState<Category | "new" | null>(null);
  const [del, setDel] = useState<Category | null>(null);

  const move = async (i: number, dir: -1 | 1) => {
    const list = [...(all ?? [])];
    if (!categories?.[i + dir]) return;
    const [a, b] = [list.indexOf(categories[i]), list.indexOf(categories[i + dir])];
    [list[a], list[b]] = [list[b], list[a]];
    await db.transaction("rw", table, async () => {
      for (let k = 0; k < list.length; k++)
        await table.update(list[k].id!, { order: k + 1 });
    });
  };

  return (
    <div className="no-nav-page">
      <TopBar
        back
        title={anime ? "Edit anime categories" : "Edit categories"}
        actions={
          <IconButton
            icon="sort_by_alpha"
            label="Sort alphabetically"
            onClick={async () => {
              const list = [...(all ?? [])].sort((a, b) =>
                a.name.localeCompare(b.name),
              );
              await db.transaction("rw", table, async () => {
                for (let k = 0; k < list.length; k++)
                  await table.update(list[k].id!, { order: k + 1 });
              });
            }}
          />
        }
      />
      {categories?.length === 0 && (
        <Empty message="You have no categories. Tap the plus button to create one for organizing your library." />
      )}
      <div className="list narrow" style={{ paddingBottom: 96 }}>
        {categories?.map((c, i) => (
          <div className="row" key={c.id} style={{ cursor: "default" }}>
            <Icon name={hasRule(c.rule) ? "auto_awesome" : "label"} className="lead" />
            <div className="body">
              <div
                className="primary-text"
                style={{ opacity: c.hidden ? 0.5 : 1 }}
              >
                {c.name}
              </div>
              {hasRule(c.rule) && (
                <div className="secondary-text">{ruleText(c.rule)}</div>
              )}
            </div>
            <IconButton
              icon="arrow_upward"
              label="Move up"
              disabled={i === 0}
              onClick={() => move(i, -1)}
            />
            <IconButton
              icon="arrow_downward"
              label="Move down"
              disabled={i === categories.length - 1}
              onClick={() => move(i, 1)}
            />
            <IconButton
              icon={c.hidden ? "visibility_off" : "visibility"}
              label={c.hidden ? "Show in library" : "Hide from library"}
              onClick={() => table.update(c.id!, { hidden: !c.hidden })}
            />
            <IconButton
              icon="explicit"
              label={c.nsfw ? "NSFW: tap to untag" : "Tag as NSFW"}
              active={!!c.nsfw}
              onClick={() => {
                table.update(c.id!, { nsfw: !c.nsfw });
                toast(c.nsfw ? `${c.name} shows everywhere again` : `${c.name} ${HIDDEN}`, undefined, 8000);
              }}
            />
            <IconButton icon="edit" label="Edit" onClick={() => setEdit(c)} />
            <IconButton
              icon="delete"
              label="Delete"
              onClick={() => setDel(c)}
            />
          </div>
        ))}
      </div>
      <button className="fab no-nav" onClick={() => setEdit("new")}>
        <Icon name="add" /> Add
      </button>
      {edit && (
        <EditDialog
          anime={anime}
          category={edit === "new" ? null : edit}
          existing={all ?? []}
          onClose={() => setEdit(null)}
        />
      )}
      {del && (
        <ConfirmDialog
          title="Delete category"
          message={`Do you wish to delete the category "${del.name}"?`}
          confirmLabel="Delete"
          onClose={() => setDel(null)}
          onConfirm={async () => {
            if (anime) {
              await db.transaction(
                "rw",
                db.animeCategories,
                db.anime,
                async () => {
                  await db.animeCategories.delete(del.id!);
                  const affected = await db.anime
                    .filter((a) => (a.categories ?? []).includes(del.id!))
                    .toArray();
                  for (const a of affected)
                    await db.anime.update(a.id, {
                      categories: a.categories.filter((x) => x !== del.id),
                    });
                },
              );
              return;
            }
            await db.transaction("rw", db.categories, db.manga, async () => {
              await db.categories.delete(del.id!);
              const affected = await db.manga
                .filter((m) => m.categories.includes(del.id!))
                .toArray();
              for (const m of affected)
                await db.manga.update(m.id, {
                  categories: m.categories.filter((x) => x !== del.id),
                });
            });
          }}
        />
      )}
    </div>
  );
}

/** "Action or Comedy, not Horror, Ongoing" */
function ruleText(r: CategoryRule) {
  return [
    r.genres?.length && r.genres.join(" or "),
    r.not?.length && `not ${r.not.join(" or ")}`,
    r.status !== undefined && STATUS_LABEL[r.status],
  ]
    .filter(Boolean)
    .join(", ");
}

/** What a smart category takes: tapping a genre asks for it, leaves it out, then lets it go. */
function RuleEditor({
  anime,
  id,
  rule,
  onChange,
}: {
  anime: boolean;
  id?: number;
  rule: CategoryRule;
  onChange: (r: CategoryRule) => void;
}) {
  const [q, setQ] = useState("");
  const library =
    useLiveQuery(
      async () =>
        (anime ? db.anime : db.manga).where("favorite").equals(1).toArray() as Promise<
          { genres: string[]; status: number; categories: number[]; custom?: { genres?: string[]; status?: number } }[]
        >,
      [anime],
    ) ?? [];
  // the library's genres, most used first; the chosen ones always show
  const count = new Map<string, { name: string; n: number }>();
  for (const s of library)
    for (const g of new Set(s.custom?.genres ?? s.genres ?? [])) {
      const k = g.trim().toLowerCase();
      if (!k) continue;
      const c = count.get(k);
      if (c) c.n++;
      else count.set(k, { name: g.trim(), n: 1 });
    }
  const yes = rule.genres ?? [];
  const no = rule.not ?? [];
  const chosen = [...yes, ...no];
  const isIn = (list: string[], g: string) => list.some((x) => x.toLowerCase() === g.toLowerCase());
  const others = [...count.values()]
    .sort((a, b) => b.n - a.n)
    .map((c) => c.name)
    .filter((g) => !isIn(chosen, g) && g.toLowerCase().includes(q.trim().toLowerCase()))
    .slice(0, 30);
  const without = (list: string[], g: string) => list.filter((x) => x.toLowerCase() !== g.toLowerCase());
  const next = (g: string) =>
    onChange(
      isIn(yes, g)
        ? { ...rule, genres: without(yes, g), not: [...no, g] }
        : isIn(no, g)
          ? { ...rule, not: without(no, g) }
          : { ...rule, genres: [...yes, g] },
    );
  const match = hasRule(rule) ? library.filter((s) => fits(rule, s)).length : 0;
  const leaving = hasRule(rule) && id ? library.filter((s) => (s.categories ?? []).includes(id) && !fits(rule, s)).length : 0;
  return (
    <div className="rule-editor">
      <label>
        Status
        <select
          className="textfield"
          value={rule.status ?? ""}
          onChange={(e) => onChange({ ...rule, status: e.target.value === "" ? undefined : Number(e.target.value) })}
        >
          <option value="">Any</option>
          {Object.entries(STATUS_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
      <label>
        Genres
        <input className="textfield" type="search" placeholder="Find a genre" value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      <p className="muted small-text">Tap once: any of these. Twice: none of these.</p>
      <div className="chips">
        {[...chosen, ...others].map((g) => (
          <button
            key={g}
            type="button"
            className={`chip${isIn(yes, g) ? " selected" : isIn(no, g) ? " excluded" : ""}`}
            aria-label={`${g}${isIn(yes, g) ? ": wanted" : isIn(no, g) ? ": left out" : ""}`}
            onClick={() => next(g)}
          >
            {isIn(yes, g) ? <Icon name="check" /> : isIn(no, g) ? <Icon name="block" /> : null}
            {g}
          </button>
        ))}
      </div>
      <p role="status">
        {hasRule(rule)
          ? `${match} of your series fit${match === 1 ? "s" : ""}.${leaving ? ` ${leaving} in it now ${leaving === 1 ? "doesn't" : "don't"}, and will leave this category (not your library).` : ""}`
          : "Choose a status or a genre."}
      </p>
    </div>
  );
}

function EditDialog({
  anime,
  category,
  existing,
  onClose,
}: {
  anime: boolean;
  category: Category | null;
  existing: Category[];
  onClose: () => void;
}) {
  const table = anime ? db.animeCategories : db.categories;
  const [name, setName] = useState(category?.name ?? "");
  const [rule, setRule] = useState<CategoryRule | null>(hasRule(category?.rule) ? category.rule : null);
  const incomplete = !!rule && !hasRule(rule);
  const taken = existing.some(
    (c) =>
      c.id !== category?.id &&
      c.name.toLowerCase() === name.trim().toLowerCase(),
  );
  const save = async () => {
    if (!name.trim() || taken || incomplete) return;
    const order = Math.max(0, ...existing.map((c) => c.order)) + 1;
    if (category) await table.update(category.id!, { name: name.trim(), ...(rule || category.rule ? { rule } : {}) });
    // anime categories get their ids here (big random ones, so devices never pick the same)
    else if (anime)
      await db.animeCategories.add({
        id: randomId(),
        name: name.trim(),
        order,
        ...(rule && { rule }),
      });
    else await db.categories.add({ name: name.trim(), order, ...(rule && { rule }) });
    toast(category ? "Category saved" : "Category added");
    onClose();
  };
  return (
    <Dialog
      title={category ? "Edit category" : "Add category"}
      small={!rule}
      onClose={onClose}
      actions={
        <>
          <button className="btn text" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn text"
            onClick={save}
            disabled={!name.trim() || taken || incomplete}
          >
            {category ? "OK" : "Add"}
          </button>
        </>
      }
    >
      <input
        className="textfield"
        autoFocus
        placeholder="Name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && save()}
      />
      {taken && (
        <p className="error-text small-text">
          A category with this name already exists!
        </p>
      )}
      <div className="row" style={{ padding: "8px 0" }} onClick={() => setRule(rule ? null : {})}>
        <div className="body">
          <div className="primary-text">Fills itself</div>
          <div className="secondary-text wrap">By genre and status, now and with every series you add</div>
        </div>
        <Switch label="Fills itself" checked={!!rule} onChange={(v) => setRule(v ? {} : null)} />
      </div>
      {rule && <RuleEditor anime={anime} id={category?.id} rule={rule} onChange={setRule} />}
    </Dialog>
  );
}
