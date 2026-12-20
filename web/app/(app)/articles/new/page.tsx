"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { ArticleForm } from "@/components/ArticleForm";

function NewArticle() {
  const params = useSearchParams();
  return <ArticleForm initialBarcode={params.get("barcode") ?? undefined} />;
}

export default function NewArticlePage() {
  return (
    <Suspense>
      <NewArticle />
    </Suspense>
  );
}
