"use client"

// ============================================================
// card-movements.tsx
// Lista de movimientos de tarjeta, dentro de la pestaña "Tarjetas".
//
// El presupuesto dice CUÁNTO se lleva gastado; esta vista dice EN QUÉ:
// todos los gastos imputados a una tarjeta (importados del extracto o
// manuales con tarjeta asignada), filtrables por tarjeta y por mes.
//
// Reglas heredadas del resto del módulo, no reinventadas:
//   * Un mes cuyos gastos no están en memoria se muestra como NO DISPONIBLE
//     con botón para cargarlo, nunca como una lista vacía creíble y falsa.
//   * Los gastos en memoria ya vienen sin los 'card_import_excluded'.
//   * Solo lectura: editar o borrar se hace en el Historial, que ya protege
//     los campos intocables de los importados (external_id, importe…).
// ============================================================

import { useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { ChevronLeft, ChevronRight, Loader2, ReceiptText } from "lucide-react"
import { cn, formatCurrency, formatDateToString, formatMonthLabel } from "@/lib/utils"
import type { Expense } from "@/hooks/use-expenses-hybrid"
import type { User } from "@supabase/supabase-js"

interface CardMovementsProps {
  user: User | null
  expenses: Expense[]
  availableMonths: string[]
  isMonthLoaded: (month: string) => boolean
  loadMonth: (month: string) => Promise<void>
  loadingMonth: string | null
}

const TODAS = "todas"

export function CardMovementsView({
  user,
  expenses,
  availableMonths,
  isMonthLoaded,
  loadMonth,
  loadingMonth,
}: CardMovementsProps) {
  const mesActual = formatDateToString(new Date()).slice(0, 7)
  const [mes, setMes] = useState(mesActual)
  const [tarjeta, setTarjeta] = useState(TODAS)

  // Misma unión de meses que Inicio y el presupuesto: con gastos (cargados o
  // no) más el mes en curso.
  const meses = useMemo(
    () =>
      Array.from(
        new Set(
          availableMonths.concat(expenses.map(e => e.date.slice(0, 7))).concat([mesActual])
        )
      ).sort(),
    [availableMonths, expenses, mesActual]
  )
  const indice = meses.indexOf(mes)

  // Tarjetas vistas en los gastos cargados, para el filtro.
  const tarjetas = useMemo(
    () =>
      Array.from(
        new Set(expenses.map(e => e.cardLast4).filter((l): l is string => !!l))
      ).sort(),
    [expenses]
  )

  // Movimientos del mes y filtro elegidos, más recientes primero. El empate de
  // fecha se rompe por id para que el orden sea estable entre renders.
  const movimientos = useMemo(
    () =>
      expenses
        .filter(
          e =>
            !!e.cardLast4 &&
            e.date.startsWith(mes) &&
            (tarjeta === TODAS || e.cardLast4 === tarjeta)
        )
        .sort((a, b) => (a.date === b.date ? (a.id < b.id ? 1 : -1) : a.date < b.date ? 1 : -1)),
    [expenses, mes, tarjeta]
  )
  const total = useMemo(
    () => movimientos.reduce((suma, e) => suma + e.amount, 0),
    [movimientos]
  )

  const irAlMes = (m: string) => {
    setMes(m)
    if (!isMonthLoaded(m)) void loadMonth(m)
  }

  if (!user) return null // el aviso de cuenta ya lo da el importador, debajo

  const mesCargado = isMonthLoaded(mes)
  const cargandoMes = loadingMonth === mes

  const fechaCorta = (iso: string) =>
    new Date(iso + "T00:00:00").toLocaleDateString("es-ES", {
      day: "numeric",
      month: "short",
    })

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ReceiptText className="h-5 w-5" />
          Movimientos de tarjeta
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Selector de mes, con las mismas flechas que Inicio */}
        <div className="flex items-center justify-center gap-4">
          <Button
            variant="outline"
            size="icon"
            onClick={() => indice > 0 && irAlMes(meses[indice - 1])}
            disabled={indice <= 0}
            aria-label="Mes anterior"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="font-medium min-w-36 text-center capitalize">
            {formatMonthLabel(mes)}
          </span>
          <Button
            variant="outline"
            size="icon"
            onClick={() => indice < meses.length - 1 && irAlMes(meses[indice + 1])}
            disabled={indice >= meses.length - 1}
            aria-label="Mes siguiente"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>

        {tarjetas.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Aún no hay movimientos de tarjeta: importa un extracto (debajo) o asigna una
            tarjeta a un gasto manual y aparecerán aquí.
          </p>
        ) : (
          <>
            {/* Filtro por tarjeta, solo si hay más de una */}
            {tarjetas.length > 1 && (
              <div className="flex flex-wrap items-center justify-center gap-2">
                {[TODAS].concat(tarjetas).map(t => (
                  <button
                    key={t}
                    onClick={() => setTarjeta(t)}
                    className={cn(
                      "px-3 py-1 rounded-full border text-sm transition-colors",
                      tarjeta === t
                        ? "bg-blue-600 border-blue-600 text-white"
                        : "border-border text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {t === TODAS ? "Todas" : `•••• ${t}`}
                  </button>
                ))}
              </div>
            )}

            {!mesCargado ? (
              // Mes fuera de la ventana y sin cargar: nunca una lista vacía falsa.
              <div className="text-center py-6 text-sm text-muted-foreground">
                {cargandoMes ? (
                  <span className="inline-flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Cargando los gastos de {formatMonthLabel(mes)}…
                  </span>
                ) : (
                  <>
                    <p className="mb-2">Los gastos de este mes no están cargados.</p>
                    <Button variant="outline" size="sm" onClick={() => void loadMonth(mes)}>
                      Cargar {formatMonthLabel(mes)}
                    </Button>
                  </>
                )}
              </div>
            ) : movimientos.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-4">
                Sin movimientos de tarjeta en {formatMonthLabel(mes)}
                {tarjeta !== TODAS ? ` para la •••• ${tarjeta}` : ""}.
              </p>
            ) : (
              <>
                <div className="flex items-center justify-between text-sm border-b pb-2">
                  <span className="text-muted-foreground">
                    {movimientos.length === 1
                      ? "1 movimiento"
                      : `${movimientos.length} movimientos`}
                  </span>
                  <span>
                    Total:{" "}
                    <span className="font-semibold">{formatCurrency(total)}</span>
                  </span>
                </div>

                <ul className="divide-y">
                  {movimientos.map(e => (
                    <li key={e.id} className="py-2.5 flex items-center gap-3">
                      <span className="text-xs text-muted-foreground w-12 shrink-0 capitalize">
                        {fechaCorta(e.date)}
                      </span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-sm font-medium truncate">
                          {e.note || e.merchant || e.category}
                        </span>
                        <span className="block text-xs text-muted-foreground truncate">
                          {e.category}
                          {tarjeta === TODAS && tarjetas.length > 1 && ` · •••• ${e.cardLast4}`}
                          {e.source !== "card_import" && " · manual"}
                        </span>
                      </span>
                      <span className="text-right shrink-0">
                        <span className="block text-sm font-semibold">
                          {formatCurrency(e.amount)}
                        </span>
                        {/* Divisa de origen cuando el gasto no nació en euros */}
                        {e.currency && e.currency !== "EUR" && e.originalAmount != null && (
                          <span className="block text-xs text-muted-foreground">
                            {e.originalAmount.toLocaleString("es-ES", {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}{" "}
                            {e.currency}
                          </span>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>

                <p className="text-xs text-muted-foreground">
                  Para editar o eliminar un movimiento, hazlo desde el Historial.
                </p>
              </>
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}
