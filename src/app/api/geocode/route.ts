import { NextRequest, NextResponse } from "next/server";

interface NominatimAddress {
  road?: string;
  pedestrian?: string;
  neighbourhood?: string;
  suburb?: string;
  village?: string;
  city_district?: string;
  town?: string;
  city?: string;
  county?: string;
  state?: string;
  country?: string;
}

interface NominatimResponse {
  display_name?: string;
  address?: NominatimAddress;
}

function formatAddress(data: NominatimResponse, lat: number, lon: number): string {
  const addr = data.address;
  if (!addr) {
    return data.display_name || `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
  }

  const street = addr.road || addr.pedestrian || addr.neighbourhood;
  const area = addr.village || addr.suburb || addr.city_district;
  const city = addr.city || addr.town || addr.county;
  const province = addr.state;

  const parts = [street, area, city, province].filter(
    (part, index, self): part is string =>
      Boolean(part) && self.indexOf(part) === index
  );

  if (parts.length > 0) {
    return parts.join(", ");
  }

  return data.display_name || `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const latRaw = searchParams.get("lat");
  const lonRaw = searchParams.get("lon");

  const lat = Number(latRaw);
  const lon = Number(lonRaw);

  if (
    latRaw === null ||
    lonRaw === null ||
    Number.isNaN(lat) ||
    Number.isNaN(lon) ||
    lat < -90 ||
    lat > 90 ||
    lon < -180 ||
    lon > 180
  ) {
    return NextResponse.json(
      { error: "Invalid latitude or longitude" },
      { status: 400 }
    );
  }

  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
      lat
    )}&lon=${encodeURIComponent(lon)}&accept-language=id`;

    const response = await fetch(url, {
      headers: {
        "User-Agent": "TimestampCameraPWA/1.0 (https://localhost)",
      },
      next: { revalidate: 60 },
    });

    if (!response.ok) {
      return NextResponse.json({
        address: `${lat.toFixed(5)}, ${lon.toFixed(5)}`,
        fallback: true,
      });
    }

    const data = (await response.json()) as NominatimResponse;
    return NextResponse.json({
      address: formatAddress(data, lat, lon),
      fallback: false,
    });
  } catch {
    return NextResponse.json({
      address: `${lat.toFixed(5)}, ${lon.toFixed(5)}`,
      fallback: true,
    });
  }
}
