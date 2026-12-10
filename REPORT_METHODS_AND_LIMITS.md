# Report methods and limits

The printable report is intended for crisis coordinators, mayors and planning teams. This page explains the calculations behind its headlines and where a change belongs in the code.

## Flood extent and timing

EFAS maps provide the peak depth for each return period on the imported grid. A weather scenario estimates a return period from the annual maxima of 48-hour rain in the archive and interpolates between the available maps. The interpolation uses the log of the return period. EFAS resolution is about 90 m in the study exports, so the grid can miss small streams and street-level obstructions.

Time is a fraction of the scenario duration. The shared curve rises smoothly until 45% of the event, stays at peak until 60%, then recedes. A terrain-based delay shifts onset across the valley. The default maximum shift is 15% of the event, and the scenario's slope setting can change it. For each cell, depth is the mapped peak minus the unfilled fraction of the nearby channel depth, floored at zero. The timing is illustrative. The map and drill use the same rising curve to calculate route closures. [Flood timing](js/simulation/flood-timing.js) · [Cell water depth](js/simulation/hydrology.js)

Use the July 2021 satellite outlines to check local agreement across the supplied mapped area. Coverage still depends on the source mapping and export for the selected study. [Data formats](docs/data-formats.md)

## People, routes and shelter

1. **Residents.** The export apportions GHS-POP residents to eligible GHS-OBAT buildings by estimated residential volume. The browser associates each building with a hazard cell. The drill groups residents in areas of about 400 m and uses the resident-weighted median flood onset when available. [Area export](backend/area_export.py) · [Drill preparation](js/simulation/drill-preparation.js)
2. **Departures.** The clock uses scenario minutes. The warning lead time is subtracted from the first group's water arrival. Residents who follow the order depart over an interval twice as long as the assumed preparation time. The public-shelter share distinguishes those who need a modeled place from those leaving for family or friends.
3. **Routes and closures.** Route costs are computed on streets when the road network is available. The drill includes traffic delays and blocks a route when water crosses the configured car depth limit. The defaults and assumptions are shown in the app. [Routing](js/simulation/routing.js) · [Model parameters](data/params.json)
4. **Shelters.** Eligibility considers the safety zone, 2021 footprint, separation from flooded cells and road access. Candidates are ranked on nearby residents at risk, capacity, height above floodwater and distance from floodwater. Capacity comes from a matched published record or estimated floor area divided by 3.5 m² per person. The estimate omits staffing and service constraints. Unknown capacities require an explicit scenario value to count in the plan. [Shelter ranking](js/simulation/shelter-candidates.js)
5. **Status and rescue.** Cohorts retain their state transitions through the run. Residents can remain upstairs if the building height clears the water plus the configured storey height, subject to riverbank rules. The rescue curve allocates modeled rescue capacity to trapped and stuck residents. The report's *not yet evacuated* total at 60% includes trapped and stuck residents who remain, people without a shelter place, and people upstairs. These are scenario statuses. [Drill model](js/simulation/drill-model.js) · [Timeline counts](js/simulation/drill-timeline.js)

## Report evidence

- **Headline exposure.** Automatically loaded areas can use their own `summary.json` for headline counts. Datasets without an export summary use the calculated peak values. The detailed depth tables associate buildings with the active browser grid. Totals can differ when a building falls on a cell edge or a different building layer is used.
- **Costs and sensitivity.** Cost estimates combine depth–damage relationships with floor area and scenario response assumptions. Annex B varies one input at a time around the run. The sensitivity ranking depends on the selected area and settings. The parameter registry carries sources, units and placeholder flags. [Costs](js/reports/costs.js) · [Sensitivity](js/reports/metrics.js)
- **Cross-border capacity.** The report flags a planning need for additional shelter capacity when at least one resident has no place at the modeled peak.
- **Areas and post-2021 measures.** Locality rows use named places. Municipal boundaries are available in the shipped studies. Data availability varies for team API areas. Policy measures record desk research and the sources supplied with it. [Data sources](js/reports/sources.js)

[Open the report implementation](js/reports/report.js) for rendering changes. [Data credits](README.md#data-credits) lists the underlying sources. Use the model for comparing planning assumptions and consult observed records for claims about the 2021 event.
