import './globals.css';

export const metadata = {
  title: 'NimbusLab - mini IaaS console',
  description:
    'A small infrastructure-as-a-service console: place VMs on a pool of simulated hosts, run their lifecycle, migrate them live, and bill each tenant from the event log.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
