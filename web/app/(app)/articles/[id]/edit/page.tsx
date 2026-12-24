"use client";

import { useParams } from "next/navigation";
import { ArticleForm } from "@/components/ArticleForm";

export default function EditArticlePage() {
  const { id } = useParams<{ id: string }>();
  return <ArticleForm articleId={Number(id)} />;
}
