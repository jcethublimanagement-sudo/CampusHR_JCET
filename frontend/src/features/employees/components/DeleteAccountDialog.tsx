import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle, UserX } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { ApiError } from '@/services/api';
import { deleteAccount } from '../api/employees';

/** For someone who has left and asked for their account to be deleted. */
export function DeleteAccountDialog({
  employeeId,
  name,
  onDeleted,
}: {
  employeeId: string;
  name: string;
  onDeleted: () => void;
}) {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: () => deleteAccount(employeeId),
    onSuccess: () => {
      // Refetching personal details would record a view of them.
      queryClient.removeQueries({ queryKey: ['personal-details', employeeId] });
      for (const key of [
        'employees',
        'logins',
        'onboarding',
        'account-requests',
      ])
        void queryClient.invalidateQueries({ queryKey: [key] });
      setOpen(false);
      onDeleted();
      toast.success(`Deleted ${name}’s account and personal details.`);
    },
    onError: (error) =>
      toast.error(
        error instanceof ApiError
          ? error.message
          : 'Could not delete the account. Try again.',
      ),
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !remove.isPending && setOpen(next)}
    >
      <DialogTrigger asChild>
        <Button variant="outline">
          <UserX />
          Delete account
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Delete {name}’s account?</DialogTitle>
          <DialogDescription>
            This removes their login, email, phone number and personal details,
            including those used for AISHE. Their name, employee ID and leave,
            attendance and service records stay. This cannot be undone.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            variant="outline"
            disabled={remove.isPending}
            onClick={() => setOpen(false)}
          >
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
          >
            {remove.isPending && <LoaderCircle className="animate-spin" />}
            Delete permanently
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
