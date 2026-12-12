import { useLiveQuery } from "dexie-react-hooks";
import { useState } from "react";
import {
  ConfirmDialog,
  Dialog,
  Empty,
  Icon,
  IconButton,
  TopBar,
} from "../components/ui";
import { db, type Category } from "../db";
import { toast } from "../lib/store";
import { randomId } from "../lib/sync";

/** The categories of the manga library, or with [anime] of the anime library (kept apart, as in Aniyomi). */
export default function Categories({ anime = false }: { anime?: boolean }) {
  const table = anime ? db.animeCategories : db.categories;
  const categories = useLiveQuery(
    () => table.orderBy("order").toArray(),
    [anime],
  );
  const [edit, setEdit] = useState<Category | "new" | null>(null);
  const [del, setDel] = useState<Category | null>(null);

  const move = async (i: number, dir: -1 | 1) => {
    const list = [...(categories ?? [])];
    const j = i + dir;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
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
              const list = [...(categories ?? [])].sort((a, b) =>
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
            <Icon name="label" className="lead" />
            <div className="body">
              <div
                className="primary-text"
                style={{ opacity: c.hidden ? 0.5 : 1 }}
              >
                {c.name}
              </div>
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
            <IconButton icon="edit" label="Rename" onClick={() => setEdit(c)} />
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
          existing={categories ?? []}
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
  const taken = existing.some(
    (c) =>
      c.id !== category?.id &&
      c.name.toLowerCase() === name.trim().toLowerCase(),
  );
  const save = async () => {
    if (!name.trim() || taken) return;
    const order = Math.max(0, ...existing.map((c) => c.order)) + 1;
    if (category) await table.update(category.id!, { name: name.trim() });
    // anime categories get their ids here (big random ones, so devices never pick the same)
    else if (anime)
      await db.animeCategories.add({
        id: randomId(),
        name: name.trim(),
        order,
      });
    else await db.categories.add({ name: name.trim(), order });
    toast(category ? "Category renamed" : "Category added");
    onClose();
  };
  return (
    <Dialog
      title={category ? "Rename category" : "Add category"}
      small
      onClose={onClose}
      actions={
        <>
          <button className="btn text" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn text"
            onClick={save}
            disabled={!name.trim() || taken}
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
    </Dialog>
  );
}
