'use client';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { patch } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import type { Task } from '@/lib/tasks';

/**
 * Sürükle-bırak ile alt görev yapma (24.12.2026, Cenk): görevi basılı tutup (telefonda) ya da fareyle tutup başka bir
 * görevin üstüne bırakınca o görevin alt görevi olur. Yalnız görev yöneticisinde; alt görevi olan görev ve bağlı kaydı
 * olan görev taşınmaz (sunucu da denetler). Bırakınca "Geri al" çıkar.
 */
type Ctx = {
  dragId: string | null;
  overId: string | null;
  canDrag: (t: Task) => boolean;
  canDrop: (t: Task) => boolean;
  /** Fareyle (HTML sürükle-bırak). */
  mouse: (t: Task) => {
    draggable: boolean;
    onDragStart: (e: React.DragEvent) => void;
    onDragEnd: () => void;
    onDragOver: (e: React.DragEvent) => void;
    onDragLeave: () => void;
    onDrop: (e: React.DragEvent) => void;
  };
  /** Telefonda basılı tutma: başlatır; parmak hareketi belge düzeyinde izlenir. */
  startTouch: (t: Task, x: number, y: number, label: string) => void;
};

const TaskDndContext = createContext<Ctx | null>(null);
export const useTaskDnd = () => useContext(TaskDndContext);

export function TaskDndProvider({ tasks, enabled, children }: { tasks: Task[]; enabled: boolean; children: ReactNode }) {
  const t = useTranslations('tasks');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [ghost, setGhost] = useState<{ x: number; y: number; label: string } | null>(null);
  const byId = useRef(new Map<string, Task>());
  byId.current = new Map(tasks.map((x) => [x.id, x]));
  const state = useRef<{ drag: string | null; over: string | null }>({ drag: null, over: null });

  const canDrag = useCallback((x: Task) => enabled && x.status === 'OPEN' && !x.parentId && !x.ref && x.subtaskCount.total === 0, [enabled]);
  const canDrop = useCallback((x: Task) => enabled && x.status === 'OPEN' && !x.parentId && !!state.current.drag && state.current.drag !== x.id, [enabled]);

  const move = useCallback(
    async (childId: string, parentId: string) => {
      const child = byId.current.get(childId);
      const parent = byId.current.get(parentId);
      if (!child || !parent) return;
      try {
        const moved = await patch<Task>(`/tasks/${child.id}`, { version: child.version, parentId: parent.id });
        void qc.invalidateQueries({ queryKey: ['tasks'] });
        toast.success(t('movedUnder', { title: child.title, parent: parent.title }), {
          duration: 6000,
          action: {
            label: t('undo'),
            onClick: async () => {
              try {
                await patch(`/tasks/${child.id}`, { version: moved.version, parentId: null });
                void qc.invalidateQueries({ queryKey: ['tasks'] });
              } catch (e) {
                toast.error(errorText(e));
              }
            },
          },
        });
      } catch (e) {
        toast.error(errorText(e));
      }
    },
    [qc, t, errorText],
  );

  const end = useCallback(() => {
    state.current = { drag: null, over: null };
    setDragId(null);
    setOverId(null);
    setGhost(null);
  }, []);

  // Telefonda sürükleme: kaydırmayı durdurur, parmağın altındaki görevi bulur, bırakınca taşır.
  useEffect(() => {
    if (!ghost) return;
    const find = (x: number, y: number) => {
      const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-task-drop]');
      const id = el?.dataset.taskDrop ?? null;
      const target = id ? byId.current.get(id) : undefined;
      return target && canDrop(target) ? id : null;
    };
    const onMove = (e: TouchEvent) => {
      e.preventDefault();
      const p = e.touches[0];
      if (!p) return;
      setGhost((g) => (g ? { ...g, x: p.clientX, y: p.clientY } : g));
      const id = find(p.clientX, p.clientY);
      state.current.over = id;
      setOverId(id);
    };
    const onEnd = () => {
      const { drag, over } = state.current;
      end();
      if (drag && over) void move(drag, over);
    };
    document.addEventListener('touchmove', onMove, { passive: false });
    document.addEventListener('touchend', onEnd);
    document.addEventListener('touchcancel', end);
    return () => {
      document.removeEventListener('touchmove', onMove);
      document.removeEventListener('touchend', onEnd);
      document.removeEventListener('touchcancel', end);
    };
  }, [ghost !== null, canDrop, end, move]); // eslint-disable-line react-hooks/exhaustive-deps

  const ctx: Ctx = {
    dragId,
    overId,
    canDrag,
    canDrop,
    mouse: (x) => ({
      draggable: canDrag(x),
      onDragStart: (e) => {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', x.title);
        state.current = { drag: x.id, over: null };
        setDragId(x.id);
      },
      onDragEnd: end,
      onDragOver: (e) => {
        if (!canDrop(x)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (state.current.over !== x.id) {
          state.current.over = x.id;
          setOverId(x.id);
        }
      },
      onDragLeave: () => {
        if (state.current.over === x.id) {
          state.current.over = null;
          setOverId(null);
        }
      },
      onDrop: (e) => {
        e.preventDefault();
        const drag = state.current.drag;
        end();
        if (drag && drag !== x.id) void move(drag, x.id);
      },
    }),
    startTouch: (x, cx, cy, label) => {
      if (!canDrag(x)) return;
      state.current = { drag: x.id, over: null };
      setDragId(x.id);
      setGhost({ x: cx, y: cy, label });
    },
  };

  return (
    <TaskDndContext.Provider value={ctx}>
      {children}
      {ghost && (
        <div
          aria-hidden
          className="pointer-events-none fixed z-[60] max-w-[70vw] -translate-x-1/2 -translate-y-[130%] truncate rounded-xl bg-night px-3 py-2 text-sm font-medium text-white shadow-lg"
          style={{ left: ghost.x, top: ghost.y }}
        >
          {ghost.label}
        </div>
      )}
      {dragId && <p className="sr-only" aria-live="polite">{t('dragHint')}</p>}
    </TaskDndContext.Provider>
  );
}
