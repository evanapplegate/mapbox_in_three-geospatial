# Mapbox/Maplibre Integration

This workspace contains a new Storybook story that demonstrates how to use Mapbox (or any XYZ/WMTS source) as the base layer for `three-geospatial`, replacing Google 3D Tiles or Cesium.

## How to use

1.  Run the Storybook:
    ```sh
    pnpm nx storybook
    ```
2.  Open the Storybook in your browser (usually http://localhost:4400).
3.  Navigate to **atmosphere** > **Atmosphere** > **Mapbox**.
4.  In the Controls panel (bottom or right), find the **mapbox** section.
5.  Paste your Mapbox Access Token into the **mapboxToken** field.

## Implementation Details

The integration is implemented in `storybook/src/atmosphere/Atmosphere-Mapbox.tsx`.
It uses `XYZTilesPlugin` from `3d-tiles-renderer` to load tiles from a Mapbox XYZ URL template:
`https://api.mapbox.com/styles/v1/mapbox/satellite-v9/tiles/{z}/{x}/{y}?access_token={token}`

You can change this URL to point to any other XYZ source (e.g., OpenStreetMap, Maplibre style, etc.) by modifying the `url` prop passed to `XYZTilesPlugin`.

## WebGL2 Support

This implementation resides in the `storybook/src` directory, which targets WebGL2, fulfilling your requirement to avoid WebGPU for now.



