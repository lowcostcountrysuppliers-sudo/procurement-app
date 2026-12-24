"use client";
import { startTransition, useActionState } from "react";

// Like <form action>, but keeps what the person typed (and the files they chose) when the server returns an error.
export function useFormAction<S>(serverAction: (prev: Awaited<S>, fd: FormData) => S | Promise<S>, initial: Awaited<S>) {
  const [state, action, pending] = useActionState(serverAction, initial);
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
    startTransition(() => action(fd));
  };
  return { state, onSubmit, pending };
}
