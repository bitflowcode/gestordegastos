import { NextRequest, NextResponse } from 'next/server'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { sugerirCategoria } from '@/lib/merchant-category'

// Crear cliente de Supabase con Service Role Key para bypasear RLS
const getSupabaseAdmin = () => {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  
  if (!supabaseUrl || !supabaseServiceKey) {
    return null
  }
  
  return createClient(supabaseUrl, supabaseServiceKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    }
  })
}

// Interfaz para los datos que envía el scheduler del Hetzner (y antes n8n)
interface N8nExpenseData {
  amount: number
  category?: string
  date?: string
  note?: string
  merchant?: string
  confidence?: number
  source?: string
  originalData?: any
  // Identificador estable del origen (p. ej. "email-<id del mensaje de Gmail>").
  // Con él, reprocesar el mismo email NO duplica el gasto: upsert contra el
  // índice único (user_id, external_id) que ya usa el importador de extractos.
  externalId?: string
  userId: string
  apiKey: string // Para autenticación
}

export async function POST(request: NextRequest) {
  try {
    const data: N8nExpenseData = await request.json()
    
    // Validar API key (puedes usar un hash del user ID + secret)
    const expectedApiKey = generateApiKey(data.userId)
    if (data.apiKey !== expectedApiKey) {
      return NextResponse.json(
        { error: 'Invalid API key' }, 
        { status: 401 }
      )
    }

    // Validar datos mínimos
    if (!data.amount || data.amount <= 0) {
      return NextResponse.json(
        { error: 'Invalid amount' }, 
        { status: 400 }
      )
    }

    // Procesar fecha (usar actual si no viene)
    const expenseDate = data.date || new Date().toISOString().slice(0, 10)
    
    const supabaseAdmin = getSupabaseAdmin()

    if (!supabaseAdmin) {
      return NextResponse.json(
        { error: 'Database not configured. Missing SUPABASE_SERVICE_ROLE_KEY' }, 
        { status: 500 }
      )
    }

    // Categoría: SIEMPRE validada contra las categorías reales del usuario,
    // también cuando viene en la petición. El prompt de la automatización
    // ofrece categorías genéricas ('Hosting', 'Publicidad'…) que el usuario
    // puede no tener, y como `category` es texto libre sin clave ajena, una
    // desconocida dejaría el gasto fuera de todos los filtros y de la leyenda
    // del gráfico (mismo defecto que ya se corrigió con la antigua tabla fija).
    const categoriasUsuario = await categoriasDelUsuario(supabaseAdmin, data.userId)
    const category =
      (data.category && categoriasUsuario.includes(data.category))
        ? data.category
        : sugerirCategoria(
            `${data.category || ''} ${data.merchant || ''} ${data.note || ''}`,
            categoriasUsuario
          ) ?? 'Otros'

    // Crear el gasto en Supabase
    const newExpense: Record<string, unknown> = {
      user_id: data.userId,
      amount: data.amount,
      category: category,
      date: expenseDate,
      note: buildNote(data),
      is_recurring: false,
      merchant: data.merchant || null,
    }
    if (data.externalId) newExpense.external_id = data.externalId

    // 'email' exige el CHECK ampliado (sql/04_source_email.sql). Si la base
    // aún no lo tiene, el primer intento falla con 23514 y se reintenta sin
    // source: el gasto entra igualmente (como 'manual') en vez de perderse.
    const insertar = (fila: Record<string, unknown>) =>
      data.externalId
        ? // Upsert anti-duplicados: reprocesar el mismo email no crea otra
          // fila. ignoreDuplicates SIEMPRE (nunca DO UPDATE: no se pisa lo
          // que el usuario haya editado). Sin fila devuelta = ya existía.
          supabaseAdmin
            .from('user_expenses')
            .upsert(fila, { onConflict: 'user_id,external_id', ignoreDuplicates: true })
            .select()
            .maybeSingle()
        : supabaseAdmin.from('user_expenses').insert(fila).select().single()

    let { data: insertedExpense, error } = await insertar({ ...newExpense, source: 'email' })
    if (error && error.code === '23514') {
      ;({ data: insertedExpense, error } = await insertar(newExpense))
    }

    if (error) {
      console.error('Database error:', error)
      return NextResponse.json(
        { error: 'Failed to create expense' },
        { status: 500 }
      )
    }

    if (!insertedExpense) {
      // Upsert ignorado: este externalId ya estaba registrado. Para el
      // scheduler es un éxito (debe etiquetar el email como procesado y no
      // volver a intentarlo), no un error.
      return NextResponse.json({
        success: true,
        duplicated: true,
        message: 'Expense already registered (same externalId); nothing inserted'
      })
    }

    // Respuesta exitosa con datos del gasto creado
    return NextResponse.json({
      success: true,
      expense: {
        id: insertedExpense.id,
        amount: insertedExpense.amount,
        category: insertedExpense.category,
        date: insertedExpense.date,
        note: insertedExpense.note
      },
      message: 'Expense created successfully via n8n'
    })

  } catch (error) {
    console.error('Webhook error:', error)
    return NextResponse.json(
      { error: 'Internal server error' }, 
      { status: 500 }
    )
  }
}

// Función para generar API key del usuario
function generateApiKey(userId: string): string {
  const secret = process.env.N8N_WEBHOOK_SECRET || 'default-secret'
  return Buffer.from(`${userId}:${secret}`).toString('base64')
}

/**
 * Categorías reales del usuario. Si no se pueden leer, lista vacía y la
 * resolución cae a 'Otros': es preferible una categoría visible y corregible
 * a bloquear una automatización.
 */
async function categoriasDelUsuario(
  supabaseAdmin: SupabaseClient,
  userId: string
): Promise<string[]> {
  const { data: filas, error } = await supabaseAdmin
    .from('user_categories')
    .select('name')
    .eq('user_id', userId)

  if (error) console.error('Error leyendo las categorías del usuario:', error)

  return (filas || []).map((c: { name: string }) => c.name)
}

// Función para construir nota descriptiva
function buildNote(data: N8nExpenseData): string {
  let note = data.note || ''
  
  // Agregar información del merchant si existe
  if (data.merchant && !note.includes(data.merchant)) {
    note = `${data.merchant}${note ? ' - ' + note : ''}`
  }
  
  // Agregar indicador de origen automático
  const sourceIndicators: Record<string, string> = {
    'email': '📧 Auto-importado desde email',
    'folder': '📁 Auto-importado desde carpeta',
    'manual': '🤖 Procesado automáticamente',
    'n8n-test': '🧪 Prueba desde n8n'
  }
  
  const sourceLabel = sourceIndicators[data.source || 'manual'] || '🔄 Importado automáticamente'
  note += ` (${sourceLabel})`
  
  return note
}

// GET para verificar que el endpoint funciona
export async function GET() {
  return NextResponse.json({
    message: 'n8n webhook endpoint is working',
    timestamp: new Date().toISOString()
  })
} 