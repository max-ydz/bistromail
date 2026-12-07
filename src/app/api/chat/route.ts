import { NextResponse } from "next/server";
import { z } from "zod";
import { runRestaurantAgent } from "@/lib/agent";
import { getAuthenticatedUser } from "@/lib/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const ChatPostSchema = z.object({
  conversationId: z.string().uuid().optional().nullable(),
  message: z.string().trim().min(1, "Veuillez saisir une question.").max(4000),
});

export async function GET(request: Request) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const requestedConvId = searchParams.get("conversationId");
  const admin = createSupabaseAdminClient();

  const { data: conversations } = await admin
    .from("conversations")
    .select("id, title, updated_at")
    .eq("user_id", user.id)
    .order("updated_at", { ascending: false })
    .limit(30);

  if (requestedConvId === "new") {
    return NextResponse.json({
      conversations: conversations ?? [],
      activeConversationId: null,
      messages: [],
    });
  }

  const activeConvId =
    requestedConvId ?? (conversations?.[0]?.id as string | undefined) ?? null;

  if (!activeConvId) {
    return NextResponse.json({
      conversations: [],
      activeConversationId: null,
      messages: [],
    });
  }

  const { data: messages } = await admin
    .from("messages")
    .select("id, role, content, sources, created_at")
    .eq("conversation_id", activeConvId)
    .eq("user_id", user.id)
    .order("created_at", { ascending: true });

  return NextResponse.json({
    conversations: conversations ?? [],
    activeConversationId: activeConvId,
    messages: messages ?? [],
  });
}

export async function POST(request: Request) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  let payload: z.infer<typeof ChatPostSchema>;
  try {
    const raw = await request.json();
    payload = ChatPostSchema.parse(raw);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Requête invalide.",
      },
      { status: 400 }
    );
  }

  const admin = createSupabaseAdminClient();
  let conversationId = payload.conversationId ?? null;

  if (conversationId) {
    const { data: existing } = await admin
      .from("conversations")
      .select("id")
      .eq("id", conversationId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (!existing) {
      conversationId = null;
    }
  }

  if (!conversationId) {
    const title =
      payload.message.length > 52
        ? `${payload.message.slice(0, 49)}...`
        : payload.message;

    const { data: created, error: createError } = await admin
      .from("conversations")
      .insert({
        user_id: user.id,
        title,
      })
      .select("id")
      .single();

    if (createError || !created) {
      return NextResponse.json(
        { error: createError?.message ?? "Impossible de créer la discussion" },
        { status: 500 }
      );
    }
    conversationId = created.id as string;
  }

  const { data: priorMessages } = await admin
    .from("messages")
    .select("role, content")
    .eq("conversation_id", conversationId)
    .eq("user_id", user.id)
    .order("created_at", { ascending: true })
    .limit(12);

  await admin.from("messages").insert({
    conversation_id: conversationId,
    user_id: user.id,
    role: "user",
    content: payload.message,
    sources: [],
  });

  try {
    const { answer, sources } = await runRestaurantAgent({
      userId: user.id,
      question: payload.message,
      history: (priorMessages ?? []) as Array<{
        role: "user" | "assistant";
        content: string;
      }>,
    });

    const { data: savedAssistant, error: saveError } = await admin
      .from("messages")
      .insert({
        conversation_id: conversationId,
        user_id: user.id,
        role: "assistant",
        content: answer,
        sources,
      })
      .select("id, role, content, sources, created_at")
      .single();

    await admin
      .from("conversations")
      .update({ updated_at: new Date().toISOString() })
      .eq("id", conversationId);

    if (saveError || !savedAssistant) {
      return NextResponse.json(
        {
          conversationId,
          message: {
            id: crypto.randomUUID(),
            role: "assistant",
            content: answer,
            sources,
            created_at: new Date().toISOString(),
          },
        },
        { status: 200 }
      );
    }

    return NextResponse.json({
      conversationId,
      message: savedAssistant,
    });
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : "Une erreur s'est produite avec l'assistant Gemini.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const conversationId = searchParams.get("conversationId")?.trim();
  if (!conversationId) {
    return NextResponse.json(
      { error: "conversationId requis" },
      { status: 400 }
    );
  }

  const admin = createSupabaseAdminClient();
  const { error } = await admin
    .from("conversations")
    .delete()
    .eq("id", conversationId)
    .eq("user_id", user.id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
