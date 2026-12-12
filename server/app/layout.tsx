export const metadata = {
  title: "Crypto Prediction League",
  description: "Pick coins, compete weekly, win prizes.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
