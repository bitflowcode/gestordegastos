import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'

/**
 * Extracción de datos de un recibo escaneado.
 *
 * El navegador hace el OCR con Tesseract (gratis, local: la imagen nunca sale
 * del dispositivo) y manda aquí SOLO el texto. Esta ruta se lo pasa a Claude
 * Haiku con el mismo estilo de prompt que el scheduler de facturas por email
 * y devuelve los campos del gasto. Si falta ANTHROPIC_API_KEY o algo falla,
 * responde con error y el cliente cae a las regex de siempre.
 *
 * Requiere sesión de Supabase (Bearer token): la ruta gasta tokens de pago y
 * no debe ser invocable por anónimos.
 */

const MODEL = 'claude-haiku-4-5-20251001'
const MAX_TEXT = 6000

interface ScanRequest {
  text?: string
  categories?: string[]
}

export async function POST(request: NextRequest) {
  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) {
    return NextResponse.json({ error: 'Extracción con IA no configurada' }, { status: 503 })
  }

  // Autenticación: token de sesión de Supabase del usuario
  const authHeader = request.headers.get('authorization') || ''
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : ''
  if (!token) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  }
  const { data: userData, error: authError } = await supabaseAdmin.auth.getUser(token)
  if (authError || !userData?.user) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  }

  let body: ScanRequest
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'JSON inválido' }, { status: 400 })
  }

  const text = (body.text || '').trim().slice(0, MAX_TEXT)
  const categories = Array.isArray(body.categories)
    ? body.categories.filter((c) => typeof c === 'string').slice(0, 50)
    : []

  if (text.length < 10) {
    return NextResponse.json({ error: 'Texto insuficiente' }, { status: 400 })
  }

  const prompt = `Texto extraído por OCR de un recibo, ticket o confirmación de compra (puede tener errores de OCR):

<texto>
${text}
</texto>

Extrae los datos del gasto y responde SOLO con un JSON así, sin nada más:
{"merchant": "nombre del comercio", "amount": 12.34, "date": "AAAA-MM-DD", "category": "una de la lista", "note": "descripción breve de la compra"}

Reglas:
- "amount" es el TOTAL pagado, número con punto decimal, sin símbolo de moneda. Si hay varios importes, el total final.
- "date" es la fecha de la compra. Si no aparece, usa null.
- "category" debe ser EXACTAMENTE una de: ${categories.join(', ') || 'Otros'}. Si ninguna encaja, usa null.
- "merchant" y "note" en null si no se pueden deducir.
- Si el texto no parece un recibo o compra, responde exactamente: NO_RECIBO`

  let content = ''
  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 300,
        messages: [{ role: 'user', content: prompt }],
      }),
    })
    if (!res.ok) {
      const errText = await res.text()
      console.error('Anthropic API error:', res.status, errText.slice(0, 500))
      return NextResponse.json({ error: 'Extracción no disponible' }, { status: 502 })
    }
    const data = await res.json()
    content = (data?.content?.[0]?.text || '').trim()
  } catch (err) {
    console.error('Error llamando a Anthropic:', err)
    return NextResponse.json({ error: 'Extracción no disponible' }, { status: 502 })
  }

  if (content.includes('NO_RECIBO')) {
    return NextResponse.json({ noReceipt: true })
  }

  // Parseo con rescate: entre la primera { y la última }, por si vienen vallas
  let parsed: Record<string, unknown>
  try {
    const start = content.indexOf('{')
    const end = content.lastIndexOf('}')
    if (start === -1 || end <= start) throw new Error('sin JSON')
    parsed = JSON.parse(content.slice(start, end + 1))
  } catch {
    console.error('Respuesta de Claude no parseable:', content.slice(0, 300))
    return NextResponse.json({ error: 'Respuesta no interpretable' }, { status: 502 })
  }

  const rawAmount = Number(parsed.amount)
  const amount = Number.isFinite(rawAmount) && rawAmount > 0 ? Math.round(rawAmount * 100) / 100 : null

  let date: string | null = null
  if (typeof parsed.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date)) {
    const d = new Date(parsed.date + 'T00:00:00')
    const year = d.getFullYear()
    if (!isNaN(d.getTime()) && year >= 2015 && year <= new Date().getFullYear() + 1) {
      date = parsed.date
    }
  }

  const merchant = typeof parsed.merchant === 'string' && parsed.merchant.trim() ? parsed.merchant.trim().slice(0, 120) : null
  const note = typeof parsed.note === 'string' && parsed.note.trim() ? parsed.note.trim().slice(0, 200) : null
  const category =
    typeof parsed.category === 'string' && categories.includes(parsed.category) ? parsed.category : null

  return NextResponse.json({ merchant, amount, date, category, note })
}
