"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { useForm } from "react-hook-form"
import * as z from "zod"
import { format } from "date-fns"
import { CalendarIcon, Scan } from "lucide-react"
import { useState, useEffect } from "react"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ReceiptScanner } from "./receipt-scanner"
import { useRecurringExpenses } from "@/hooks/use-recurring-expenses"

const formSchema = z.object({
  amount: z.string().min(1, {
    message: "El importe es requerido.",
  }),
  category: z.string().min(1, {
    message: "La categoría es requerida.",
  }),
  date: z.date({
    required_error: "La fecha es requerida.",
  }),
  note: z.string().optional(),
  isRecurring: z.boolean().optional(),
  // 'none' = sin tarjeta. Radix Select no admite el valor vacío.
  cardLast4: z.string().optional(),
})

export interface ExpenseFormProps {
  onSubmit: (values: z.infer<typeof formSchema>) => void
  categories: string[]
  initialValues?: {
    amount: number
    category: string
    date: Date
    note: string
    isRecurring?: boolean
    cardLast4?: string | null
  }
  addCategory?: (cat: string) => void
  /**
   * Tarjetas conocidas (last4), para imputar el gasto a una. Desplegable
   * CERRADO a propósito: se elige entre las tarjetas detectadas en los
   * extractos, no se teclea, para que un dedo torcido no invente una tarjeta
   * y desvíe el presupuesto. Sin tarjetas, el campo no se muestra.
   */
  cards?: string[]
  /** Texto del botón de envío; si no se pasa, depende de initialValues. */
  submitLabel?: string
  /**
   * Notifica si el formulario tiene cambios sin guardar, para que la pantalla
   * contenedora pueda avisar antes de salir. Se resetea a false al desmontar.
   */
  onDirtyChange?: (dirty: boolean) => void
}

export function ExpenseForm({ onSubmit, categories, initialValues, addCategory, cards, submitLabel, onDirtyChange }: ExpenseFormProps) {
  const [showScanner, setShowScanner] = useState(false)
  const [addingCategory, setAddingCategory] = useState(false)
  const [newCategory, setNewCategory] = useState("")
  const { addRecurring } = useRecurringExpenses()
  const [isNativeDate, setIsNativeDate] = useState(false)
  
  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: initialValues
      ? {
          amount: initialValues.amount.toString(),
          category: initialValues.category,
          date: typeof initialValues.date === 'string' ? new Date(initialValues.date) : initialValues.date,
          note: initialValues.note,
          isRecurring: initialValues.isRecurring || false,
          cardLast4: initialValues.cardLast4 || "none",
        }
      : {
          amount: "",
          category: "",
          date: new Date(),
          note: "",
          isRecurring: false,
          cardLast4: "none",
        },
  })

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const ua = navigator.userAgent
      if (/firefox|safari/i.test(ua) && !/chrome|chromium|edg/i.test(ua)) {
        setIsNativeDate(true)
      }
    }
  }, [])

  // El formulario de revisión del escáner ya valida y el usuario ya corrigió
  // ahí lo que quiso: su botón guarda el gasto directamente. Antes solo
  // rellenaba este formulario y hacía falta un segundo botón que nadie
  // esperaba; si cambiabas de pantalla, el gasto escaneado se perdía.
  const handleScannerSubmit = (scannedValues: any) => {
    setShowScanner(false)
    onSubmit(scannedValues)
  }

  const isDirty = form.formState.isDirty
  useEffect(() => {
    onDirtyChange?.(isDirty)
  }, [isDirty, onDirtyChange])
  useEffect(() => {
    return () => onDirtyChange?.(false)
  }, [onDirtyChange])

  if (showScanner) {
    return (
      <ReceiptScanner
        categories={categories}
        onSubmit={handleScannerSubmit}
        onClose={() => setShowScanner(false)}
        submitLabel={submitLabel ?? (initialValues ? "Guardar Cambios" : "Agregar Gasto")}
      />
    )
  }

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit((values) => {
          if (values.isRecurring) {
            const date = values.date instanceof Date ? values.date : new Date(values.date)
            addRecurring({
              amount: parseFloat(values.amount),
              category: values.category,
              day: date.getDate(),
              note: values.note,
            })
            // Marcar el gasto original como recurrente añadiendo la nota y un flag
            if (!values.note?.includes('🔄')) {
              values.note = (values.note ? values.note + ' ' : '') + '🔄 (recurrente)'
            }
          }
          onSubmit(values)
        })}
        className="space-y-8"
      >
        {/* Botón del escáner */}
        <div className="flex justify-center">
          <Button
            type="button"
            variant="outline"
            onClick={() => setShowScanner(true)}
            className="w-full"
          >
            <Scan className="h-4 w-4 mr-2" />
            Escanear Recibo
          </Button>
        </div>
        <FormField
          control={form.control}
          name="amount"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Importe</FormLabel>
              <FormControl>
                <Input
                  type="number"
                  step="0.01"
                  placeholder="0.00"
                  inputMode="decimal"
                  pattern="[0-9]*"
                  style={{ fontSize: 16 }}
                  {...field}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="category"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Categoría</FormLabel>
              <Select
                key={categories.length} // Force re-render when categories change
                onValueChange={(val) => {
                  if (val === "__new__") {
                    setAddingCategory(true)
                  } else {
                    field.onChange(val)
                  }
                }}
                value={field.value}
              >
                <FormControl>
                  <SelectTrigger>
                    <SelectValue placeholder="Selecciona una categoría" />
                  </SelectTrigger>
                </FormControl>
                <SelectContent>
                  {categories.map((category) => (
                    <SelectItem key={category} value={category}>
                      {category}
                    </SelectItem>
                  ))}
                  <SelectItem value="__new__" className="text-blue-600 font-semibold">
                    + Nueva categoría
                  </SelectItem>
                </SelectContent>
              </Select>
              {addingCategory && (
                <div className="flex gap-2 mt-2">
                  <Input
                    autoFocus
                    placeholder="Nombre de la nueva categoría"
                    value={newCategory}
                    onChange={e => setNewCategory(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter' && newCategory.trim()) {
                        e.preventDefault()
                        if (addCategory) addCategory(newCategory.trim())
                        field.onChange(newCategory.trim())
                        setAddingCategory(false)
                        setNewCategory("")
                      }
                      if (e.key === 'Escape') {
                        setAddingCategory(false)
                        setNewCategory("")
                      }
                    }}
                  />
                  <Button
                    type="button"
                    onClick={() => {
                      if (newCategory.trim()) {
                        if (addCategory) addCategory(newCategory.trim())
                        field.onChange(newCategory.trim())
                        setAddingCategory(false)
                        setNewCategory("")
                      }
                    }}
                  >
                    Añadir
                  </Button>
                  <Button type="button" variant="ghost" onClick={() => { setAddingCategory(false); setNewCategory("") }}>Cancelar</Button>
                </div>
              )}
              <FormMessage />
            </FormItem>
          )}
        />

        <div className="space-y-2">
          <div className="text-sm font-medium">¿Es un gasto recurrente?</div>
          <div className="flex gap-4 items-center">
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="recurring"
                checked={!form.watch('isRecurring')}
                onChange={() => form.setValue('isRecurring', false)}
              />
              No recurrente
            </label>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="recurring"
                checked={form.watch('isRecurring')}
                onChange={() => form.setValue('isRecurring', true)}
              />
              Recurrente
            </label>
          </div>
        </div>

        <FormField
          control={form.control}
          name="date"
          render={({ field }) => (
            <FormItem className="flex flex-col">
              <FormLabel>Fecha</FormLabel>
              {/*
                En Firefox y Safari se usa el input nativo type="date" para máxima compatibilidad.
                En el resto de navegadores se usa el calendario visual con popover.
              */}
              {isNativeDate ? (
                <FormControl>
                  <Input
                    type="date"
                    value={field.value ? format(field.value, "yyyy-MM-dd") : ""}
                    onChange={e => {
                      const val = e.target.value
                      field.onChange(val ? new Date(val) : null)
                    }}
                  />
                </FormControl>
              ) : (
                <Popover>
                  <PopoverTrigger asChild>
                    <FormControl>
                      <Button
                        variant={"outline"}
                        className={cn("w-full pl-3 text-left font-normal", !field.value && "text-muted-foreground")}
                      >
                        {field.value ? format(field.value, "dd/MM/yyyy") : <span>Selecciona una fecha</span>}
                        <CalendarIcon className="ml-auto h-4 w-4 opacity-50" />
                      </Button>
                    </FormControl>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0 z-[9999]" align="start">
                    <Calendar
                      mode="single"
                      selected={field.value}
                      onSelect={(date) => {
                        field.onChange(date)
                        // Cerrar el popover después de seleccionar fecha
                        if (typeof window !== 'undefined') {
                          const popoverTrigger = document.querySelector('[aria-expanded="true"]') as HTMLButtonElement
                          if (popoverTrigger) {
                            popoverTrigger.click()
                          }
                        }
                      }}
                      initialFocus
                    />
                  </PopoverContent>
                </Popover>
              )}
              <FormMessage />
            </FormItem>
          )}
        />

        {cards && cards.length > 0 && (
          <FormField
            control={form.control}
            name="cardLast4"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Tarjeta (opcional)</FormLabel>
                <Select onValueChange={field.onChange} value={field.value ?? "none"}>
                  <FormControl>
                    <SelectTrigger>
                      <SelectValue placeholder="Sin tarjeta" />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    <SelectItem value="none">Sin tarjeta</SelectItem>
                    {cards.map((last4) => (
                      <SelectItem key={last4} value={last4}>
                        •••• {last4}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  Un gasto imputado a una tarjeta cuenta en su presupuesto sin salir del extracto.
                </p>
                <FormMessage />
              </FormItem>
            )}
          />
        )}

        <FormField
          control={form.control}
          name="note"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Nota (opcional)</FormLabel>
              <FormControl>
                <Input placeholder="Añade una nota..." {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        <Button type="submit" className="w-full">
          {submitLabel ?? (initialValues ? "Guardar Cambios" : "Agregar Gasto")}
        </Button>
      </form>
    </Form>
  )
}

