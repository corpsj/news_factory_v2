import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 관리자 화면에서 이미지는 /media/* 로 직접 서빙하므로 Next 이미지 최적화는 쓰지 않는다.
  images: { unoptimized: true },
};

export default nextConfig;
