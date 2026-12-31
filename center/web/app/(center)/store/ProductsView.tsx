"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import {
  formatRupees,
  PART_QUALITIES,
  PART_QUALITY_LABELS,
  STORE_CATEGORIES,
  STORE_CATEGORY_LABELS,
  STORE_IMAGE_MAX_BYTES,
  STORE_LOW_STOCK,
  type ServiceRow,
  type StoreCategory,
  type StoreProductRow,
} from "@gizmocare/shared";
import { Icon, ICONS } from "@/components/Icon";
import { ActiveBadge, btnPrimary, EmptyState, FilterPills, TableBox } from "@/components/ui/bits";
import { Dialog } from "@/components/ui/Dialog";
import { FormActions, FormError, formBool, formInt, formText, SelectField, TextAreaField, TextField, Toggle } from "@/components/ui/form";
import { paiseToRupees, rupeesToPaise, send, useAction } from "@/lib/client-api";

const photoUrl = (p: StoreProductRow) => `/api/public/store/products/${p.id}/image?v=${p.imageVersion ?? ""}`;

export function ProductsView({
  tabs,
  mode,
  products,
  services,
  category,
  q,
  canEdit,
}: {
  tabs: ReactNode;
  mode: "products" | "low";
  products: StoreProductRow[];
  services: ServiceRow[];
  category: StoreCategory | null;
  q: string;
  canEdit: boolean;
}) {
  const [editing, setEditing] = useState<StoreProductRow | "new" | null>(null);
  const tab = mode === "low" ? "low" : "products";
  const link = (c: StoreCategory | null) => `/store?tab=${tab}${c ? `&category=${c}` : ""}${q ? `&q=${encodeURIComponent(q)}` : ""}`;
  return (
    <section className="mt-8">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        {tabs}
        <div className="flex flex-wrap items-center gap-2">
          <form action="/store" className="flex gap-2">
            <input type="hidden" name="tab" value={tab} />
            {category && <input type="hidden" name="category" value={category} />}
            <label className="sr-only" htmlFor="product-q">
              Search products
            </label>
            <input id="product-q" name="q" defaultValue={q} placeholder="Product name" className="field w-60" />
          </form>
          {canEdit && (
            <button type="button" className={btnPrimary} onClick={() => setEditing("new")}>
              <Icon path={ICONS.plus} size={18} /> New product
            </button>
          )}
        </div>
      </div>
      <div className="mb-4">
        <FilterPills
          label="Category"
          items={[{ href: link(null), label: "All categories", active: !category }, ...STORE_CATEGORIES.map((c) => ({ href: link(c), label: STORE_CATEGORY_LABELS[c], active: category === c }))]}
        />
      </div>

      {mode === "low" && (
        <p className="mb-4 text-[14px] text-muted">{STORE_LOW_STOCK} or fewer left, emptiest first. Click a product to update its stock.</p>
      )}

      {products.length === 0 ? (
        <EmptyState>{q || category ? "No products match." : mode === "low" ? "Every product has enough stock." : "No products yet. Add one to sell it on the website."}</EmptyState>
      ) : (
        <TableBox minWidth={900}>
          <thead>
            <tr>
              <th>Product</th>
              <th>Category</th>
              <th>Price</th>
              <th>Stock</th>
              <th>Sold</th>
              <th>On website</th>
            </tr>
          </thead>
          <tbody>
            {products.map((p) => (
              <tr key={p.id} className={canEdit ? "cursor-pointer hover:bg-card" : undefined} onClick={canEdit ? () => setEditing(p) : undefined}>
                <td>
                  <div className="flex items-center gap-3">
                    {p.hasImage ? (
                      // eslint-disable-next-line @next/next/no-img-element -- small thumbnail from the API
                      <img src={photoUrl(p)} alt="" width={48} height={48} className="h-12 w-12 shrink-0 rounded-xl border border-line object-cover" />
                    ) : (
                      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-card text-faint">
                        <Icon path={ICONS.store} size={20} />
                      </span>
                    )}
                    <span className="min-w-0">
                      <span className="block font-medium">{p.name}</span>
                      <span className="block text-[13px] text-muted">
                        {[p.partQuality ? PART_QUALITY_LABELS[p.partQuality] : null, p.warrantyDays ? `${p.warrantyDays} days warranty` : null, services.find((s) => s.id === p.serviceId)?.name].filter(Boolean).join(" · ") || "Accessory"}
                      </span>
                    </span>
                  </div>
                </td>
                <td>{STORE_CATEGORY_LABELS[p.category]}</td>
                <td className="tabular-nums">
                  <span className="font-medium">{formatRupees(p.pricePaise)}</span>
                  {p.mrpPaise && p.mrpPaise > p.pricePaise && (
                    <span className="block text-[13px] text-muted">
                      <span className="line-through">{formatRupees(p.mrpPaise)}</span> · {Math.round((1 - p.pricePaise / p.mrpPaise) * 100)}% off
                    </span>
                  )}
                </td>
                <td>
                  <StockBadge qty={p.stockQty} />
                </td>
                <td className="tabular-nums">{p.soldQty}</td>
                <td>
                  <ActiveBadge active={p.isActive} />
                </td>
              </tr>
            ))}
          </tbody>
        </TableBox>
      )}
      <Dialog drawer open={editing !== null} onClose={() => setEditing(null)} title={editing === "new" ? "New product" : "Edit product"}>
        {editing !== null && <ProductForm product={editing === "new" ? undefined : editing} services={services} onDone={() => setEditing(null)} />}
      </Dialog>
    </section>
  );
}

function StockBadge({ qty }: { qty: number }) {
  const [tone, text] = qty === 0 ? ["bg-bad-bg text-bad", "Out of stock"] : qty <= STORE_LOW_STOCK ? ["bg-warn-bg text-warn", `Only ${qty} left`] : ["bg-card text-body", `${qty} in stock`];
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-[12px] font-medium tabular-nums ${tone}`}>{text}</span>;
}

function ProductForm({ product, services, onDone }: { product?: StoreProductRow; services: ServiceRow[]; onDone: () => void }) {
  const router = useRouter();
  const { run, busy, error, fieldErrors } = useAction();
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);

  async function uploadPhoto(id: string) {
    if (!photo) return true;
    const res = await fetch(`/api/store-products/${id}/image`, { method: "PUT", headers: { "content-type": photo.type }, body: photo }).catch(() => null);
    if (res?.ok) return true;
    const body = (await res?.json().catch(() => null)) as { error?: { message?: string } } | null;
    setPhotoError(body?.error?.message ?? "The photo couldn't be uploaded.");
    return false;
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPhotoError(null);
    const f = new FormData(e.currentTarget);
    const mrp = formText(f, "mrp");
    const body = {
      name: formText(f, "name"),
      category: formText(f, "category") || undefined,
      serviceId: formText(f, "serviceId") || null,
      description: formText(f, "description"),
      pricePaise: rupeesToPaise(formText(f, "price")),
      mrpPaise: mrp ? rupeesToPaise(mrp) : null,
      partQuality: formText(f, "partQuality") || null,
      warrantyDays: formInt(f, "warrantyDays"),
      stockQty: formInt(f, "stockQty"),
      isActive: product ? formBool(f, "isActive") : true,
    };
    const saved = await run(() => send<{ id?: string }>(product ? "PATCH" : "POST", product ? `/store-products/${product.id}` : "/store-products", body));
    if (!saved) return;
    const id = product?.id ?? saved.id!;
    if (await uploadPhoto(id)) onDone();
    router.refresh();
  }

  const errs = { ...fieldErrors, price: fieldErrors.pricePaise, mrp: fieldErrors.mrpPaise };
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <TextField label="Product name" name="name" defaultValue={product?.name} errors={errs} required />
      <div className="grid gap-4 sm:grid-cols-3">
        <SelectField label="Category" name="category" defaultValue={product?.category ?? ""} errors={errs}>
          <option value="">Pick a category</option>
          {STORE_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {STORE_CATEGORY_LABELS[c]}
            </option>
          ))}
        </SelectField>
        <SelectField label="Fits (optional)" name="serviceId" defaultValue={product?.serviceId ?? ""} errors={errs}>
          <option value="">Any device</option>
          {services.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </SelectField>
        <SelectField label="Part quality" name="partQuality" defaultValue={product?.partQuality ?? ""} errors={errs}>
          <option value="">Not a part</option>
          {PART_QUALITIES.map((q) => (
            <option key={q} value={q}>
              {PART_QUALITY_LABELS[q]}
            </option>
          ))}
        </SelectField>
      </div>
      <div className="grid gap-4 sm:grid-cols-4">
        <TextField label="Price (₹)" name="price" type="number" min={1} step={1} defaultValue={product ? paiseToRupees(product.pricePaise) : ""} errors={errs} required />
        <TextField label="MRP (₹, optional)" name="mrp" type="number" min={1} step={1} defaultValue={product?.mrpPaise ? paiseToRupees(product.mrpPaise) : ""} errors={errs} />
        <TextField label="Warranty (days)" name="warrantyDays" type="number" min={0} step={1} defaultValue={product?.warrantyDays ?? 0} errors={errs} />
        <TextField label="In stock" name="stockQty" type="number" min={0} step={1} defaultValue={product?.stockQty ?? 0} errors={errs} required />
      </div>
      <TextAreaField label="Description (shown to customers)" name="description" defaultValue={product?.description} errors={errs} />
      <div className="flex flex-col gap-1.5">
        <span className="text-sm text-muted">Photo</span>
        <div className="flex items-center gap-3">
          <label htmlFor="photo" className="cursor-pointer rounded-xl border border-line bg-white px-4 py-2.5 text-[14px] font-medium text-ink hover:bg-card">
            {photo ? "Change photo" : product?.hasImage ? "Replace photo" : "Upload photo"}
          </label>
          <span className="truncate text-[14px] text-muted">{photo ? photo.name : product?.hasImage ? "A photo is on the website" : "No photo yet"}</span>
          <input
            id="photo"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => {
              const file = e.target.files?.[0] ?? null;
              setPhotoError(file && file.size > STORE_IMAGE_MAX_BYTES ? "The photo is too big. Use one under 3 MB." : null);
              setPhoto(file && file.size <= STORE_IMAGE_MAX_BYTES ? file : null);
            }}
            className="sr-only"
          />
        </div>
        <p className="text-[13px] text-faint">JPG, PNG or WebP, under 3 MB. A square photo on a plain background looks best.</p>
        {photoError && <p className="text-[13px] text-bad">{photoError}</p>}
      </div>
      {product && <Toggle name="isActive" label="On sale on the website" defaultChecked={product.isActive} />}
      <FormError message={error} />
      <FormActions busy={busy} onCancel={onDone} submitLabel={product ? "Save" : "Create product"} />
    </form>
  );
}
