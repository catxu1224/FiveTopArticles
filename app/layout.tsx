import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "绿识 GreenLens｜绿色贷款智能认定平台",
  description: "面向银行绿色贷款的智能认定、数据溯源与质量管控平台。",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="zh-CN"><body>{children}</body></html>;
}
