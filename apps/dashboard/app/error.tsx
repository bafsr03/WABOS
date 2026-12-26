'use client';

export default function AppError({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="grid min-h-screen place-items-center px-6 text-center">
      <div>
        <h1 className="text-xl font-semibold text-fg">Algo salió mal</h1>
        <p className="mx-auto mt-2 max-w-sm text-sm text-muted">Tus datos guardados están a salvo. Vuelve a intentarlo; si sigue igual, cierra la app y ábrela de nuevo.</p>
        <button onClick={reset} className="mt-5 min-h-11 rounded-xl bg-brand px-5 text-sm font-semibold text-white">Reintentar</button>
      </div>
    </main>
  );
}
