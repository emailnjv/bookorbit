# Weekly tracker delivery check

This synthetic issue checks document delivery. Keep the final line in the saved article.

## Results

| Item              | Value | Notes                     |
| ----------------- | ----: | ------------------------- |
| Reports delivered |     3 | One retry                 |
| Issues created    |     2 | One correction [^edition] |

The expected fraction is $2/3$. The following equation should remain legible offline.

$$
x = \frac{1}{n}\sum_{i=1}^{n} x_i
$$

```mermaid
graph LR
  A[Report] --> B[Issue]
  B --> C[Original]
  B --> D[Correction]
```

```json
{ "status": "ready", "edition": 2 }
```

See [the example citation](https://example.org/) and [the results table](#results).

[^edition]: Each edition has independent reading progress.

END-BOOKORBIT-DELIVERY-CHECK-17
