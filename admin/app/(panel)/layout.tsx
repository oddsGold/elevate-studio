import AppLayout from "@admin/components/layout/AppLayout";

export default function PanelLayout({ children }: { children: React.ReactNode }) {
  return <AppLayout>{children}</AppLayout>;
}
