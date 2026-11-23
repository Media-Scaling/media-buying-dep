import { Toaster as Sonner } from "sonner";

type ToasterProps = React.ComponentProps<typeof Sonner>;

const Toaster = ({ ...props }: ToasterProps) => {
  return (
    <Sonner
      className="toaster group"
      toastOptions={{
        classNames: {
          toast:
            "group toast group-[.toaster]:rounded-xl group-[.toaster]:border-0 group-[.toaster]:bg-popover group-[.toaster]:text-popover-foreground group-[.toaster]:shadow-popover group-[.toaster]:backdrop-blur-xl group-[.toaster]:font-sans",
          description: "group-[.toast]:text-muted-foreground",
          actionButton:
            "group-[.toast]:rounded-full group-[.toast]:bg-primary-fill group-[.toast]:text-primary-fill-foreground",
          cancelButton:
            "group-[.toast]:rounded-full group-[.toast]:bg-fill group-[.toast]:text-foreground",
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
